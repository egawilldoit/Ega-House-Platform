#!/usr/bin/env python3
"""Drives a release APK on a running emulator against a fake local API.

Covers what unit tests and a successful compile cannot: the shrunk app opens,
signs in, shows the running timer, schedules a reminder and the background sync,
follows timer and task changes made elsewhere,
and stops the timer from the notification while the app process is dead.
"""

import json
import re
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PACKAGE = "com.egahouse.mobile"
STOP_RECEIVER = f"{PACKAGE}/com.egahouse.timernotification.TimerStopReceiver"
STOP_ACTION = "com.egahouse.timernotification.ACTION_STOP_TIMER"
TIMER_NOTIFICATION_ID = 40192
SESSION_ID = "smoke-session"
TASK_TITLE = "Smoke task"
BROWSER_TITLE = "Added in browser"
OUT = Path("smoke-output")


def iso(delta):
    moment = datetime.now(timezone.utc) + delta
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


STARTED_AT = iso(timedelta(minutes=-30))
REMIND_AT = iso(timedelta(hours=20))
state = {"running": True, "browser_task": False, "stops": [], "requests": []}


def workspace():
    active = {
        "sessionId": SESSION_ID,
        "taskId": "smoke-task",
        "startedAt": STARTED_AT,
        "elapsedLabel": "30m",
        "taskTitle": TASK_TITLE,
    }
    return {
        "activeSession": active if state["running"] else None,
        "summary": {
            "trackedTodaySeconds": 1800,
            "trackedTodayLabel": "30m",
            "trackedTotalSeconds": 1800,
            "trackedTotalLabel": "30m",
            "sessionsTodayCount": 1,
            "longestSessionSeconds": 1800,
            "longestSessionLabel": "30m",
            "longestSessionTaskTitle": TASK_TITLE,
        },
    }


def task_list():
    project = {"id": "smoke-project", "name": "Smoke project", "slug": "smoke"}
    stamp = iso(timedelta())
    task = {
        "id": "smoke-task",
        "title": TASK_TITLE,
        "description": None,
        "blockedReason": None,
        "status": "todo",
        "priority": "medium",
        "dueDate": None,
        "plannedForDate": None,
        "archivedAt": None,
        "estimateMinutes": None,
        "updatedAt": stamp,
        "focusRank": None,
        "trackedDurationSeconds": 1800,
        "project": project,
        "goal": None,
        "recurrence": None,
        "reminders": [
            {
                "id": "smoke-reminder",
                "taskId": "smoke-task",
                "remindAt": REMIND_AT,
                "channel": "email",
                "deliveryMode": "push",
                "status": "pending",
                "sentAt": None,
                "failureReason": None,
                "createdAt": stamp,
                "updatedAt": stamp,
            }
        ],
    }
    return {
        "ok": True,
        "tasks": [task, {**task, "id": "browser-task", "title": BROWSER_TITLE, "reminders": []}]
        if state["browser_task"]
        else [task],
        "counters": {
            "total": 1,
            "byStatus": {"todo": 1, "in_progress": 0, "blocked": 0, "done": 0},
            "byPriority": {"low": 0, "medium": 1, "high": 0, "urgent": 0},
            "pinned": 0,
            "overdue": 0,
            "dueToday": 0,
        },
        "filters": {
            "status": None,
            "projectId": None,
            "goalId": None,
            "priority": None,
            "due": "all",
            "sort": "updated_desc",
            "plannedForDate": None,
            "includeArchived": False,
            "limit": 200,
        },
        "projects": [project],
        "goals": [],
    }


class FakeApi(BaseHTTPRequestHandler):
    def respond(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        path = self.path.split("?")[0]
        state["requests"].append(f"{self.command} {self.path}")
        status, body = 200, None
        if path.startswith("/api/auth/"):
            body = {
                "ok": True,
                "user": {"id": "smoke-user", "email": "smoke@example.com"},
                "session": {
                    "accessToken": "smoke-access",
                    "refreshToken": "smoke-refresh",
                    "expiresAt": int(time.time()) + 86400,
                },
            }
        elif path == "/api/timer/workspace":
            body = workspace()
        elif path == "/api/timer/sessions":
            body = {"sessions": []}
        elif path == "/api/timer/stop":
            state["stops"].append(json.loads(raw))
            state["running"] = False
            body = {"ok": True}
        elif path == "/api/tasks":
            body = task_list()
        else:
            status = 404
            body = {"ok": False, "error": {"code": "NOT_FOUND", "message": "Not in the fake API."}}
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = do_POST = do_PATCH = do_PUT = do_DELETE = respond

    def log_message(self, *_args):
        pass


def adb(*args, check=False):
    result = subprocess.run(["adb", *args], capture_output=True, text=True, errors="replace")
    if check and result.returncode != 0:
        raise AssertionError(f"adb {' '.join(args)} failed: {result.stdout}{result.stderr}")
    return result.stdout


def shell(command):
    return adb("shell", command)


def pid():
    return shell(f"pidof {PACKAGE}").strip()


def assert_no_crash():
    # The crash buffer also holds other apps, so match this package only.
    crash = adb("logcat", "-d", "-b", "crash")
    if re.search(rf"Process: {re.escape(PACKAGE)}|>>> {re.escape(PACKAGE)}", crash):
        raise AssertionError("the app crashed (see crash.txt)")


def wait_for(description, probe, timeout=60):
    deadline = time.time() + timeout
    while time.time() < deadline:
        assert_no_crash()
        value = probe()
        if value:
            print(f"ok: {description}", flush=True)
            return value
        time.sleep(2)
    raise AssertionError(f"timed out: {description}")


def timer_notification():
    """The timer notification currently posted, ignoring dumpsys history."""
    active = shell("cmd notification list")
    return f"|{PACKAGE}|{TIMER_NOTIFICATION_ID}|" in active


def screenshot(name):
    data = subprocess.run(["adb", "exec-out", "screencap", "-p"], capture_output=True).stdout
    (OUT / f"{name}.png").write_bytes(data)


def find(label, clickable_class=None):
    """Center of the last on-screen node with this text or description."""
    shell("uiautomator dump /sdcard/ui.xml")
    xml = adb("exec-out", "cat", "/sdcard/ui.xml")
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return None
    match = None
    for node in root.iter("node"):
        if label not in (node.get("text"), node.get("content-desc")):
            continue
        if clickable_class and node.get("class") != clickable_class:
            continue
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
        match = ((x1 + x2) // 2, (y1 + y2) // 2)
    return match


def tap(point):
    shell(f"input tap {point[0]} {point[1]}")
    time.sleep(1)


def launch():
    shell(f"am start -W -n {PACKAGE}/.MainActivity")


def run(apk):
    adb("root")
    adb("wait-for-device")
    adb("install", "-r", apk, check=True)
    shell(f"pm grant {PACKAGE} android.permission.POST_NOTIFICATIONS")
    # Keep the soft keyboard from covering the password field.
    shell("settings put secure show_ime_with_hard_keyboard 0")
    adb("logcat", "-G", "16M")
    adb("logcat", "-c")

    launch()
    email = wait_for(
        "the app opens on the sign-in screen", lambda: find("Email", "android.widget.EditText"), 90
    )
    screenshot("1-sign-in")
    tap(email)
    shell("input text smoke@example.com")
    tap(wait_for("password field", lambda: find("Password", "android.widget.EditText")))
    shell("input text smoke-password")
    shell("input keyevent KEYCODE_ENTER")

    wait_for("signed in and loaded the timer", lambda: "GET /api/timer/workspace" in state["requests"])
    wait_for(
        "the running timer notification is posted",
        timer_notification,
    )
    wait_for(
        "the task reminder is scheduled",
        lambda: "expo.modules.notifications.NOTIFICATION_EVENT" in shell("dumpsys alarm"),
    )
    wait_for(
        "the background sync job is registered",
        lambda: f"{PACKAGE}/androidx.work.impl.background.systemjob.SystemJobService"
        in shell("dumpsys jobscheduler"),
    )
    time.sleep(5)
    screenshot("2-signed-in")
    assert_no_crash()

    alarm = re.search(
        r"expo\.modules\.notifications\.NOTIFICATION_EVENT[\s\S]{0,600}?exactAllowReason=(\S+)",
        shell("dumpsys alarm"),
    )
    if not alarm or alarm.group(1) == "N/A":
        raise AssertionError("reminders are not exact alarms")
    print(f"ok: reminders are exact alarms ({alarm.group(1)})", flush=True)

    # Changes made in the browser must appear with no touch on the phone.
    state["running"] = False
    state["browser_task"] = True
    wait_for("a browser stop removes the timer notification", lambda: not timer_notification(), 30)
    wait_for("a task added in the browser appears", lambda: find(BROWSER_TITLE), 45)
    state["running"] = True
    wait_for("a browser start shows the timer notification", timer_notification, 30)
    screenshot("3-browser-changes")
    time.sleep(5)

    # Kill only the process: force-stop would also remove the notification.
    shell("input keyevent KEYCODE_HOME")
    time.sleep(3)
    shell(f"kill -9 {pid()}")
    wait_for("the app process is dead", lambda: not pid(), 20)
    # A real tap on the action grants this temporary background-start allowance.
    shell(f"cmd deviceidle tempwhitelist -d 60000 {PACKAGE}")
    pressed_at = time.time()
    print(shell(f"am broadcast -n {STOP_RECEIVER} -a {STOP_ACTION} --es sessionId {SESSION_ID}"))
    wait_for("Stop reached the API with the app closed", lambda: state["stops"])
    stop = state["stops"][0]
    if stop.get("sessionId") != SESSION_ID:
        raise AssertionError(f"wrong session stopped: {stop}")
    if stop.get("endedAt"):
        ended = datetime.fromisoformat(stop["endedAt"].replace("Z", "+00:00")).timestamp()
        if abs(ended - pressed_at) > 15:
            raise AssertionError(f"stop time {stop['endedAt']} is not the press time")
    time.sleep(5)
    if len(state["stops"]) != 1:
        raise AssertionError(f"expected one stop, got {state['stops']}")
    wait_for(
        "the timer notification is removed",
        lambda: not timer_notification(),
        30,
    )

    launch()
    wait_for("the app reopens", lambda: find(TASK_TITLE) or None, 60)
    time.sleep(5)
    screenshot("4-reopened")
    assert_no_crash()


def main():
    OUT.mkdir(exist_ok=True)
    server = ThreadingHTTPServer(("0.0.0.0", 8787), FakeApi)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        run(sys.argv[1])
        print("Android smoke passed.")
        return 0
    except AssertionError as error:
        print(f"::error::Android smoke failed: {error}")
        screenshot("failure")
        crash = adb("logcat", "-d", "-b", "crash", "-v", "threadtime")
        print(crash[-6000:])
        print("\n".join(state["requests"][-40:]))
        return 1
    finally:
        (OUT / "logcat.txt").write_text(adb("logcat", "-d", "-v", "threadtime"))
        (OUT / "crash.txt").write_text(adb("logcat", "-d", "-b", "crash", "-v", "threadtime"))
        (OUT / "requests.txt").write_text("\n".join(state["requests"]))


if __name__ == "__main__":
    sys.exit(main())
