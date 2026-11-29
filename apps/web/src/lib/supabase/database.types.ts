export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      areas: {
        Row: {
          color: string
          created_at: string
          description: string | null
          icon: string
          id: string
          name: string
          owner_user_id: string | null
          updated_at: string
        }
        Insert: {
          color?: string
          created_at?: string
          description?: string | null
          icon?: string
          id?: string
          name: string
          owner_user_id?: string | null
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          description?: string | null
          icon?: string
          id?: string
          name?: string
          owner_user_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      agent_actors: {
        Row: {
          archived_at: string | null
          avatar_color: string
          created_at: string
          display_name: string
          id: string
          kind: string
          owner_user_id: string
          role: string | null
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          avatar_color?: string
          created_at?: string
          display_name: string
          id?: string
          kind: string
          owner_user_id?: string
          role?: string | null
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          avatar_color?: string
          created_at?: string
          display_name?: string
          id?: string
          kind?: string
          owner_user_id?: string
          role?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      agent_integration_events: {
        Row: {
          action: string
          agent_id: string | null
          agent_label: string | null
          created_at: string
          duration_ms: number | null
          error_code: string | null
          grant_id: string | null
          id: string
          ip_address: string | null
          metadata: Json
          oauth_client_id: string | null
          outcome: string
          owner_user_id: string
          request_id: string | null
          resource_id: string | null
          resource_type: string | null
          token_id: string | null
          tool_name: string | null
        }
        Insert: {
          action: string
          agent_id?: string | null
          agent_label?: string | null
          created_at?: string
          duration_ms?: number | null
          error_code?: string | null
          grant_id?: string | null
          id?: string
          ip_address?: string | null
          metadata?: Json
          oauth_client_id?: string | null
          outcome: string
          owner_user_id: string
          request_id?: string | null
          resource_id?: string | null
          resource_type?: string | null
          token_id?: string | null
          tool_name?: string | null
        }
        Update: {
          action?: string
          agent_id?: string | null
          agent_label?: string | null
          created_at?: string
          duration_ms?: number | null
          error_code?: string | null
          grant_id?: string | null
          id?: string
          ip_address?: string | null
          metadata?: Json
          oauth_client_id?: string | null
          outcome?: string
          owner_user_id?: string
          request_id?: string | null
          resource_id?: string | null
          resource_type?: string | null
          token_id?: string | null
          tool_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_integration_events_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_actors"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_integration_tokens: {
        Row: {
          agent_id: string | null
          created_at: string
          id: string
          last_used_at: string | null
          name: string
          owner_user_id: string
          revoked_at: string | null
          scopes: Json
          token_hash: string
          token_prefix: string
          updated_at: string
        }
        Insert: {
          agent_id?: string | null
          created_at?: string
          id?: string
          last_used_at?: string | null
          name: string
          owner_user_id: string
          revoked_at?: string | null
          scopes?: Json
          token_hash: string
          token_prefix: string
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          created_at?: string
          id?: string
          last_used_at?: string | null
          name?: string
          owner_user_id?: string
          revoked_at?: string | null
          scopes?: Json
          token_hash?: string
          token_prefix?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_integration_tokens_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agent_actors"
            referencedColumns: ["id"]
          },
        ]
      }
      calendar_integration_settings: {
        Row: {
          access_token_encrypted: string | null
          calendar_id: string
          connected_at: string | null
          created_at: string
          default_reminder_minutes: number
          disconnected_at: string | null
          google_account_email: string | null
          google_account_subject: string | null
          id: string
          owner_user_id: string
          provider: string
          reconnect_required_at: string | null
          reconnect_required_reason: string | null
          refresh_token_encrypted: string | null
          scheduled_task_sync_enabled: boolean
          token_expires_at: string | null
          updated_at: string
        }
        Insert: {
          access_token_encrypted?: string | null
          calendar_id?: string
          connected_at?: string | null
          created_at?: string
          default_reminder_minutes?: number
          disconnected_at?: string | null
          google_account_email?: string | null
          google_account_subject?: string | null
          id?: string
          owner_user_id?: string
          provider?: string
          reconnect_required_at?: string | null
          reconnect_required_reason?: string | null
          refresh_token_encrypted?: string | null
          scheduled_task_sync_enabled?: boolean
          token_expires_at?: string | null
          updated_at?: string
        }
        Update: {
          access_token_encrypted?: string | null
          calendar_id?: string
          connected_at?: string | null
          created_at?: string
          default_reminder_minutes?: number
          disconnected_at?: string | null
          google_account_email?: string | null
          google_account_subject?: string | null
          id?: string
          owner_user_id?: string
          provider?: string
          reconnect_required_at?: string | null
          reconnect_required_reason?: string | null
          refresh_token_encrypted?: string | null
          scheduled_task_sync_enabled?: boolean
          token_expires_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      calendar_sync_jobs: {
        Row: {
          attempts: number
          calendar_event_id: string | null
          created_at: string
          id: string
          last_error: string | null
          locked_at: string | null
          operation: string
          owner_user_id: string
          status: string
          task_id: string
          updated_at: string
          queue_version: number
          run_id: string | null
          destination_key: string
          google_account_subject: string | null
          google_account_email: string | null
          calendar_id: string | null
          generation: number
          event_exists: boolean
          claim_token: string | null
          lease_expires_at: string | null
          scheduled_at: string
          payload_hash: string | null
          outcome: string | null
          exclusion_reason: string | null
          permanent_failure: boolean
          task_updated_at: string | null
        }
        Insert: {
          attempts?: number
          calendar_event_id?: string | null
          created_at?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          operation: string
          owner_user_id: string
          status?: string
          task_id: string
          updated_at?: string
          queue_version?: number
          run_id?: string | null
          destination_key?: string
          google_account_subject?: string | null
          google_account_email?: string | null
          calendar_id?: string | null
          generation?: number
          event_exists?: boolean
          claim_token?: string | null
          lease_expires_at?: string | null
          scheduled_at?: string
          payload_hash?: string | null
          outcome?: string | null
          exclusion_reason?: string | null
          permanent_failure?: boolean
          task_updated_at?: string | null
        }
        Update: {
          attempts?: number
          calendar_event_id?: string | null
          created_at?: string
          id?: string
          last_error?: string | null
          locked_at?: string | null
          operation?: string
          owner_user_id?: string
          status?: string
          task_id?: string
          updated_at?: string
          queue_version?: number
          run_id?: string | null
          destination_key?: string
          google_account_subject?: string | null
          google_account_email?: string | null
          calendar_id?: string | null
          generation?: number
          event_exists?: boolean
          claim_token?: string | null
          lease_expires_at?: string | null
          scheduled_at?: string
          payload_hash?: string | null
          outcome?: string | null
          exclusion_reason?: string | null
          permanent_failure?: boolean
          task_updated_at?: string | null
        }
        Relationships: []
      }
      calendar_sync_runs: {
        Row: {
          id: string
          owner_user_id: string
          destination_key: string
          google_account_subject: string | null
          google_account_email: string | null
          calendar_id: string
          status: string
          retry_mode: boolean
          scan_cursor_created_at: string | null
          scan_cursor_task_id: string | null
          scan_complete: boolean
          scan_claim_token: string | null
          scan_lease_expires_at: string | null
          listing_revision: number
          listing_next_page_token: string | null
          listing_events: Json | null
          next_retry_at: string | null
          last_error: string | null
          created_at: string
          updated_at: string
          completed_at: string | null
        }
        Insert: {
          id?: string
          owner_user_id?: string
          destination_key: string
          google_account_subject?: string | null
          google_account_email?: string | null
          calendar_id: string
          status?: string
          retry_mode?: boolean
          scan_cursor_created_at?: string | null
          scan_cursor_task_id?: string | null
          scan_complete?: boolean
          scan_claim_token?: string | null
          scan_lease_expires_at?: string | null
          listing_revision?: number
          listing_next_page_token?: string | null
          listing_events?: Json | null
          next_retry_at?: string | null
          last_error?: string | null
          created_at?: string
          updated_at?: string
          completed_at?: string | null
        }
        Update: {
          id?: string
          owner_user_id?: string
          destination_key?: string
          google_account_subject?: string | null
          google_account_email?: string | null
          calendar_id?: string
          status?: string
          retry_mode?: boolean
          scan_cursor_created_at?: string | null
          scan_cursor_task_id?: string | null
          scan_complete?: boolean
          scan_claim_token?: string | null
          scan_lease_expires_at?: string | null
          listing_revision?: number
          listing_next_page_token?: string | null
          listing_events?: Json | null
          next_retry_at?: string | null
          last_error?: string | null
          created_at?: string
          updated_at?: string
          completed_at?: string | null
        }
        Relationships: []
      }
      calendar_sync_run_items: {
        Row: {
          id: string
          run_id: string
          owner_user_id: string
          task_id: string
          outcome: string
          exclusion_reason: string | null
          event_id: string | null
          payload_hash: string | null
          error_message: string | null
          job_id: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          run_id: string
          owner_user_id: string
          task_id: string
          outcome?: string
          exclusion_reason?: string | null
          event_id?: string | null
          payload_hash?: string | null
          error_message?: string | null
          job_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          run_id?: string
          owner_user_id?: string
          task_id?: string
          outcome?: string
          exclusion_reason?: string | null
          event_id?: string | null
          payload_hash?: string | null
          error_message?: string | null
          job_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      calendar_event_mappings: {
        Row: {
          id: string
          owner_user_id: string
          task_id: string
          destination_key: string
          google_account_subject: string | null
          google_account_email: string | null
          calendar_id: string
          event_id: string
          generation: number
          status: string
          metadata_verified: boolean
          payload_hash: string | null
          last_synced_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_user_id: string
          task_id: string
          destination_key: string
          google_account_subject?: string | null
          google_account_email?: string | null
          calendar_id: string
          event_id: string
          generation?: number
          status?: string
          metadata_verified?: boolean
          payload_hash?: string | null
          last_synced_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          task_id?: string
          destination_key?: string
          google_account_subject?: string | null
          google_account_email?: string | null
          calendar_id?: string
          event_id?: string
          generation?: number
          status?: string
          metadata_verified?: boolean
          payload_hash?: string | null
          last_synced_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      goals: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          created_at: string
          description: string | null
          health: string | null
          id: string
          next_step: string | null
          owner_user_id: string | null
          project_id: string
          slug: string | null
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          description?: string | null
          health?: string | null
          id?: string
          next_step?: string | null
          owner_user_id?: string | null
          project_id: string
          slug?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          created_at?: string
          description?: string | null
          health?: string | null
          id?: string
          next_step?: string | null
          owner_user_id?: string | null
          project_id?: string
          slug?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "goals_project_id_projects_id_fk"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      idea_notes: {
        Row: {
          body: string | null
          created_at: string
          id: string
          owner_user_id: string
          priority: string | null
          project_id: string | null
          status: string
          tags: string[]
          title: string
          type: string
          updated_at: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          owner_user_id?: string
          priority?: string | null
          project_id?: string | null
          status?: string
          tags?: string[]
          title: string
          type?: string
          updated_at?: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          owner_user_id?: string
          priority?: string | null
          project_id?: string | null
          status?: string
          tags?: string[]
          title?: string
          type?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "idea_notes_project_id_projects_id_fk"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          area_id: string | null
          created_at: string
          description: string | null
          id: string
          name: string
          owner_user_id: string | null
          slug: string
          status: string
          template_operation_id: string | null
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          area_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name: string
          owner_user_id?: string | null
          slug: string
          status?: string
          template_operation_id?: string | null
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          area_id?: string | null
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          owner_user_id?: string | null
          slug?: string
          status?: string
          template_operation_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_area_id_areas_id_fk"
            columns: ["area_id"]
            isOneToOne: false
            referencedRelation: "areas"
            referencedColumns: ["id"]
          },
        ]
      }
      task_sessions: {
        Row: {
          created_at: string
          duration_seconds: number | null
          ended_at: string | null
          id: string
          owner_user_id: string | null
          started_at: string
          task_id: string
          updated_at: string
          actor_kind: string
          actor_user_id: string | null
          actor_agent_id: string | null
          actor_label: string | null
          handoff_note: string | null
          work_block_id: string | null
        }
        Insert: {
          created_at?: string
          duration_seconds?: number | null
          ended_at?: string | null
          id?: string
          owner_user_id?: string | null
          started_at: string
          task_id: string
          updated_at?: string
          actor_kind?: string
          actor_user_id?: string | null
          actor_agent_id?: string | null
          actor_label?: string | null
          handoff_note?: string | null
          work_block_id?: string | null
        }
        Update: {
          created_at?: string
          duration_seconds?: number | null
          ended_at?: string | null
          id?: string
          owner_user_id?: string | null
          started_at?: string
          task_id?: string
          updated_at?: string
          actor_kind?: string
          actor_user_id?: string | null
          actor_agent_id?: string | null
          actor_label?: string | null
          handoff_note?: string | null
          work_block_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_sessions_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_reminders: {
        Row: {
          channel: string
          created_at: string
          failure_reason: string | null
          id: string
          owner_user_id: string | null
          remind_at: string
          sent_at: string | null
          status: string
          task_id: string
          updated_at: string
        }
        Insert: {
          channel?: string
          created_at?: string
          failure_reason?: string | null
          id?: string
          owner_user_id?: string | null
          remind_at: string
          sent_at?: string | null
          status?: string
          task_id: string
          updated_at?: string
        }
        Update: {
          channel?: string
          created_at?: string
          failure_reason?: string | null
          id?: string
          owner_user_id?: string | null
          remind_at?: string
          sent_at?: string | null
          status?: string
          task_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_reminders_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_recurrences: {
        Row: {
          anchor_date: string
          created_at: string
          id: string
          last_generated_at: string | null
          next_occurrence_date: string
          owner_user_id: string | null
          rule: string
          task_id: string
          timezone: string
          updated_at: string
        }
        Insert: {
          anchor_date: string
          created_at?: string
          id?: string
          last_generated_at?: string | null
          next_occurrence_date: string
          owner_user_id?: string | null
          rule: string
          task_id: string
          timezone: string
          updated_at?: string
        }
        Update: {
          anchor_date?: string
          created_at?: string
          id?: string
          last_generated_at?: string | null
          next_occurrence_date?: string
          owner_user_id?: string | null
          rule?: string
          task_id?: string
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_recurrences_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: true
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_status_events: {
        Row: {
          id: string
          owner_user_id: string
          task_id: string | null
          from_status: string | null
          to_status: string
          occurred_at: string
          operation_metadata: Json | null
          created_at: string
          actor_kind: string
          actor_user_id: string | null
          actor_agent_id: string | null
          actor_label: string | null
        }
        Insert: {
          id?: string
          owner_user_id?: string
          task_id?: string | null
          from_status?: string | null
          to_status: string
          occurred_at: string
          operation_metadata?: Json | null
          created_at?: string
          actor_kind?: string
          actor_user_id?: string | null
          actor_agent_id?: string | null
          actor_label?: string | null
        }
        Update: {
          id?: string
          owner_user_id?: string
          task_id?: string | null
          from_status?: string | null
          to_status?: string
          occurred_at?: string
          operation_metadata?: Json | null
          created_at?: string
          actor_kind?: string
          actor_user_id?: string | null
          actor_agent_id?: string | null
          actor_label?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_status_events_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_operation_receipts: {
        Row: {
          id: string
          owner_user_id: string
          operation_id: string
          task_id: string
          action: string
          before_values: Json
          after_values: Json
          created_at: string
          expires_at: string
          undone_at: string | null
        }
        Insert: {
          id?: string
          owner_user_id?: string
          operation_id: string
          task_id: string
          action: string
          before_values: Json
          after_values: Json
          created_at?: string
          expires_at: string
          undone_at?: string | null
        }
        Update: {
          id?: string
          owner_user_id?: string
          operation_id?: string
          task_id?: string
          action?: string
          before_values?: Json
          after_values?: Json
          created_at?: string
          expires_at?: string
          undone_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_operation_receipts_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      favorites: {
        Row: {
          id: string
          owner_user_id: string
          entity_kind: string
          entity_id: string
          position: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_user_id?: string
          entity_kind: string
          entity_id: string
          position?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          entity_kind?: string
          entity_id?: string
          position?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      task_activity_events: {
        Row: {
          id: string
          owner_user_id: string
          task_id: string | null
          actor_kind: string
          actor_user_id: string | null
          actor_agent_id: string | null
          actor_label: string | null
          event_kind: string
          delta: Json
          source_event_id: string | null
          occurred_at: string
          created_at: string
        }
        Insert: {
          id?: string
          owner_user_id?: string
          task_id?: string | null
          actor_kind: string
          actor_user_id?: string | null
          actor_agent_id?: string | null
          actor_label?: string | null
          event_kind: string
          delta: Json
          source_event_id?: string | null
          occurred_at: string
          created_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          task_id?: string | null
          actor_kind?: string
          actor_user_id?: string | null
          actor_agent_id?: string | null
          actor_label?: string | null
          event_kind?: string
          delta?: Json
          source_event_id?: string | null
          occurred_at?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_activity_events_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_attachments: {
        Row: {
          id: string
          owner_user_id: string
          task_id: string
          file_name: string
          storage_path: string
          mime_type: string
          size_bytes: number
          status: string
          idempotency_key: string
          upload_expires_at: string
          finalized_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_user_id?: string
          task_id: string
          file_name: string
          storage_path: string
          mime_type: string
          size_bytes: number
          status?: string
          idempotency_key: string
          upload_expires_at: string
          finalized_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          task_id?: string
          file_name?: string
          storage_path?: string
          mime_type?: string
          size_bytes?: number
          status?: string
          idempotency_key?: string
          upload_expires_at?: string
          finalized_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_attachments_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_subtasks: {
        Row: {
          id: string
          owner_user_id: string
          task_id: string
          title: string
          done: boolean
          position: number
          completed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          owner_user_id?: string
          task_id: string
          title: string
          done?: boolean
          position: number
          completed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          task_id?: string
          title?: string
          done?: boolean
          position?: number
          completed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_subtasks_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_comments: {
        Row: {
          id: string
          owner_user_id: string
          task_id: string
          author_kind: string
          author_user_id: string | null
          author_token_id: string | null
          author_ref: string
          author_label: string
          body: string
          client_request_id: string
          created_at: string
          updated_at: string
          edited_at: string | null
        }
        Insert: {
          id?: string
          owner_user_id?: string
          task_id: string
          author_kind: string
          author_user_id?: string | null
          author_token_id?: string | null
          author_ref: string
          author_label: string
          body: string
          client_request_id: string
          created_at?: string
          updated_at?: string
          edited_at?: string | null
        }
        Update: {
          id?: string
          owner_user_id?: string
          task_id?: string
          author_kind?: string
          author_user_id?: string | null
          author_token_id?: string | null
          author_ref?: string
          author_label?: string
          body?: string
          client_request_id?: string
          created_at?: string
          updated_at?: string
          edited_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_comments_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      task_comment_mentions: {
        Row: {
          id: string
          owner_user_id: string
          comment_id: string
          mention_kind: string
          mention_ref: string
          mention_label: string
          created_at: string
        }
        Insert: {
          id?: string
          owner_user_id?: string
          comment_id: string
          mention_kind: string
          mention_ref: string
          mention_label: string
          created_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          comment_id?: string
          mention_kind?: string
          mention_ref?: string
          mention_label?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_comment_mentions_comment_id_fk"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "task_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      task_comment_reactions: {
        Row: {
          id: string
          owner_user_id: string
          comment_id: string
          actor_kind: string
          actor_user_id: string | null
          actor_token_id: string | null
          actor_ref: string
          actor_label: string
          emoji: string
          created_at: string
        }
        Insert: {
          id?: string
          owner_user_id?: string
          comment_id: string
          actor_kind: string
          actor_user_id?: string | null
          actor_token_id?: string | null
          actor_ref: string
          actor_label: string
          emoji: string
          created_at?: string
        }
        Update: {
          id?: string
          owner_user_id?: string
          comment_id?: string
          actor_kind?: string
          actor_user_id?: string | null
          actor_token_id?: string | null
          actor_ref?: string
          actor_label?: string
          emoji?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_comment_reactions_comment_id_fk"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "task_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      task_saved_views: {
        Row: {
          created_at: string
          definition_json: Json | null
          due_filter: string
          goal_id: string | null
          id: string
          name: string
          owner_user_id: string | null
          project_id: string | null
          sort_value: string
          status: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          definition_json?: Json | null
          due_filter?: string
          goal_id?: string | null
          id?: string
          name: string
          owner_user_id?: string | null
          project_id?: string | null
          sort_value?: string
          status?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          definition_json?: Json | null
          due_filter?: string
          goal_id?: string | null
          id?: string
          name?: string
          owner_user_id?: string | null
          project_id?: string | null
          sort_value?: string
          status?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_saved_views_goal_id_goals_id_fk"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_saved_views_project_id_projects_id_fk"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      task_dependencies: {
        Row: {
          blocked_by_task_id: string
          created_at: string
          id: string
          owner_user_id: string
          task_id: string
        }
        Insert: {
          blocked_by_task_id: string
          created_at?: string
          id?: string
          owner_user_id?: string
          task_id: string
        }
        Update: {
          blocked_by_task_id?: string
          created_at?: string
          id?: string
          owner_user_id?: string
          task_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_dependencies_blocked_by_task_id_tasks_id_fk"
            columns: ["blocked_by_task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_dependencies_task_id_tasks_id_fk"
            columns: ["task_id"]
            isOneToOne: false
            referencedRelation: "tasks"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          archived_at: string | null
          archived_by: string | null
          blocked_reason: string | null
          board_rank: string | null
          completed_at: string | null
          created_at: string
          due_date: string | null
          description: string | null
          calendar_event_id: string | null
          calendar_reminder_minutes: number
          calendar_sync_failure_reason: string | null
          calendar_sync_enabled: boolean
          calendar_sync_status: string | null
          estimate_minutes: number | null
          focus_rank: number | null
          goal_id: string | null
          id: string
          owner_user_id: string | null
          planned_for_date: string | null
          priority: string
          project_id: string
          scheduled_end_at: string | null
          scheduled_start_at: string | null
          start_date: string | null
          status: string
          title: string
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          archived_by?: string | null
          blocked_reason?: string | null
          board_rank?: string | null
          completed_at?: string | null
          created_at?: string
          due_date?: string | null
          description?: string | null
          calendar_event_id?: string | null
          calendar_reminder_minutes?: number
          calendar_sync_failure_reason?: string | null
          calendar_sync_enabled?: boolean
          calendar_sync_status?: string | null
          estimate_minutes?: number | null
          focus_rank?: number | null
          goal_id?: string | null
          id?: string
          owner_user_id?: string | null
          planned_for_date?: string | null
          priority?: string
          project_id: string
          scheduled_end_at?: string | null
          scheduled_start_at?: string | null
          start_date?: string | null
          status?: string
          title: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          archived_by?: string | null
          blocked_reason?: string | null
          board_rank?: string | null
          completed_at?: string | null
          created_at?: string
          due_date?: string | null
          description?: string | null
          calendar_event_id?: string | null
          calendar_reminder_minutes?: number
          calendar_sync_failure_reason?: string | null
          calendar_sync_enabled?: boolean
          calendar_sync_status?: string | null
          estimate_minutes?: number | null
          focus_rank?: number | null
          goal_id?: string | null
          id?: string
          owner_user_id?: string | null
          planned_for_date?: string | null
          priority?: string
          project_id?: string
          scheduled_end_at?: string | null
          scheduled_start_at?: string | null
          start_date?: string | null
          status?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_goal_id_goals_id_fk"
            columns: ["goal_id"]
            isOneToOne: false
            referencedRelation: "goals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_project_id_projects_id_fk"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      week_reviews: {
        Row: {
          blockers: string | null
          created_at: string
          id: string
          next_steps: string | null
          official_email_claimed_at: string | null
          official_email_failure_reason: string | null
          official_email_message_id: string | null
          official_email_sent_at: string | null
          official_email_status: string | null
          owner_user_id: string | null
          summary: string | null
          updated_at: string
          week_end: string
          week_start: string
          wins: string | null
        }
        Insert: {
          blockers?: string | null
          created_at?: string
          id?: string
          next_steps?: string | null
          official_email_claimed_at?: string | null
          official_email_failure_reason?: string | null
          official_email_message_id?: string | null
          official_email_sent_at?: string | null
          official_email_status?: string | null
          owner_user_id?: string | null
          summary?: string | null
          updated_at?: string
          week_end: string
          week_start: string
          wins?: string | null
        }
        Update: {
          blockers?: string | null
          created_at?: string
          id?: string
          next_steps?: string | null
          official_email_claimed_at?: string | null
          official_email_failure_reason?: string | null
          official_email_message_id?: string | null
          official_email_sent_at?: string | null
          official_email_status?: string | null
          owner_user_id?: string | null
          summary?: string | null
          updated_at?: string
          week_end?: string
          week_start?: string
          wins?: string | null
        }
        Relationships: []
      }
      user_preferences: {
        Row: {
          user_id: string
          theme: string
          accent: string
          density: string
          reduced_motion: boolean
          launch_page: string
          task_layout: string
          task_open_mode: string
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id?: string
          theme?: string
          accent?: string
          density?: string
          reduced_motion?: boolean
          launch_page?: string
          task_layout?: string
          task_open_mode?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          user_id?: string
          theme?: string
          accent?: string
          density?: string
          reduced_motion?: boolean
          launch_page?: string
          task_layout?: string
          task_open_mode?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      calendar_sync_advance_generation: {
        Args: {
          p_job_id: string
          p_claim_token: string
          p_generation: number
          p_event_id: string
          p_payload_hash: string | null
          p_now: string
        }
        Returns: boolean
      }
      calendar_sync_claim_is_current: {
        Args: { p_job_id: string; p_claim_token: string }
        Returns: boolean
      }
      calendar_sync_complete_run_if_drained: {
        Args: { p_run_id: string; p_now: string }
        Returns: Database["public"]["Tables"]["calendar_sync_runs"]["Row"][]
      }
      calendar_sync_fail_claim: {
        Args: {
          p_job_id: string
          p_claim_token: string
          p_outcome: string
          p_exclusion_reason: string | null
          p_cooldown_at?: string
          p_last_error: string
          p_permanent: boolean
          p_now: string
        }
        Returns: boolean
      }
      calendar_sync_list_actionable_runs: {
        Args: { p_limit: number }
        Returns: Database["public"]["Tables"]["calendar_sync_runs"]["Row"][]
      }
      calendar_sync_claim_run_scan: {
        Args: { p_run_id: string; p_claim_token: string; p_now: string; p_lease_seconds: number }
        Returns: Database["public"]["Tables"]["calendar_sync_runs"]["Row"][]
      }
      calendar_sync_commit_scan_page: {
        Args: {
          p_run_id: string
          p_claim_token: string
          p_next_cursor_created_at: string | null
          p_next_cursor_task_id: string | null
          p_scan_complete: boolean
          p_items: Json
          p_jobs: Json
          p_now: string
          p_expected_cursor_created_at?: string | null
          p_expected_cursor_task_id?: string | null
          p_retry_at?: string | null
        }
        Returns: boolean
      }
      calendar_sync_resume_run_for_retry: {
        Args: { p_run_id: string; p_destination_key: string; p_retry_mode: boolean; p_now: string }
        Returns: Database["public"]["Tables"]["calendar_sync_runs"]["Row"][]
      }
      calendar_sync_enqueue_job: {
        Args: {
          p_owner_user_id: string
          p_task_id: string
          p_calendar_event_id: string
          p_operation: string
          p_destination_key: string
          p_google_account_subject: string | null
          p_google_account_email: string | null
          p_calendar_id: string
          p_generation: number
          p_event_exists: boolean
          p_now: string
        }
        Returns: undefined
      }
      calendar_sync_list_ready_destinations: {
        Args: { p_owner: string | null; p_limit: number }
        Returns: {
          owner_user_id: string
          destination_key: string
          google_account_subject: string | null
          google_account_email: string | null
          calendar_id: string
        }[]
      }
      calendar_sync_complete_legacy_job: {
        Args: { p_job_id: string; p_claim_token: string; p_status: string; p_task_status: string; p_event_id: string | null; p_failure_reason: string | null; p_update_task: boolean; p_now: string }
        Returns: boolean
      }
      calendar_sync_promote_legacy_job: {
        Args: { p_job_id: string; p_claim_token: string; p_now: string }
        Returns: boolean
      }
      create_project_from_template: {
        Args: {
          p_operation_id: string
          p_template_id: string
          p_name: string
          p_slug: string
          p_description: string | null
          p_area_id: string | null
          p_goals: Json
          p_tasks: Json
        }
        Returns: Json
      }
      promote_task_subtask: {
        Args: { p_subtask_id: string; p_new_task_id: string }
        Returns: boolean
      }
      calendar_sync_save_listing_checkpoint: {
        Args: {
          p_run_id: string
          p_expected_revision: number
          p_next_page_token: string | null
          p_events: Json
        }
        Returns: boolean
      }
      calendar_sync_fail_unclaimed_listing: {
        Args: {
          p_run_id: string
          p_expected_cursor_created_at: string | null
          p_expected_cursor_task_id: string | null
          p_pause: boolean
          p_retry_at: string | null
          p_error: string
          p_now: string
          p_expected_listing_revision?: number
        }
        Returns: boolean
      }
      calendar_sync_pause_for_authorization: {
        Args: {
          p_owner_user_id: string
          p_expected_updated_at: string
          p_expected_connected_at: string | null
          p_expected_access_token_encrypted: string | null
          p_expected_refresh_token_encrypted: string | null
          p_run_id: string | null
          p_fence_listing: boolean
          p_expected_cursor_created_at: string | null
          p_expected_cursor_task_id: string | null
          p_error: string
          p_now: string
          p_expected_listing_revision?: number
        }
        Returns: {
          credentials_marked: boolean
          run_paused: boolean
        }[]
      }
      calendar_sync_upsert_mapping: {
        Args: {
          p_owner_user_id: string
          p_task_id: string
          p_destination_key: string
          p_google_account_subject: string | null
          p_google_account_email: string | null
          p_calendar_id: string | null
          p_event_id: string
          p_generation: number
          p_payload_hash: string | null
          p_now: string
        }
        Returns: Database["public"]["Tables"]["calendar_event_mappings"]["Row"][]
      }
      create_task_comment: {
        Args: {
          p_task_id: string
          p_body: string
          p_client_request_id: string
          p_author_kind: string
          p_owner_user_id?: string | null
          p_author_token_id?: string | null
          p_mentions?: Json
        }
        Returns: Database["public"]["Tables"]["task_comments"]["Row"]
      }
      update_task_comment: {
        Args: {
          p_comment_id: string
          p_body: string
          p_author_kind: string
          p_owner_user_id?: string | null
          p_author_token_id?: string | null
          p_mentions?: Json
          p_task_id?: string | null
        }
        Returns: Database["public"]["Tables"]["task_comments"]["Row"]
      }
      delete_task_comment: {
        Args: {
          p_comment_id: string
          p_author_kind: string
          p_owner_user_id?: string | null
          p_author_token_id?: string | null
          p_task_id?: string | null
        }
        Returns: boolean
      }
      toggle_task_comment_reaction: {
        Args: {
          p_comment_id: string
          p_emoji: string
          p_actor_kind: string
          p_owner_user_id?: string | null
          p_actor_token_id?: string | null
          p_task_id?: string | null
        }
        Returns: Json
      }
      list_task_comment_mentions: {
        Args: { p_owner_user_id?: string | null }
        Returns: Json
      }
      create_task_attachment_upload: {
        Args: {
          p_task_id: string
          p_file_name: string
          p_mime_type: string
          p_size_bytes: number
          p_extension: string
          p_idempotency_key: string
        }
        Returns: Json
      }
      finalize_task_attachment: {
        Args: { p_attachment_id: string; p_size_bytes: number }
        Returns: Json
      }
      fail_task_attachment: {
        Args: { p_attachment_id: string; p_reason: string }
        Returns: boolean
      }
      delete_task_attachment: {
        Args: { p_attachment_id: string }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
