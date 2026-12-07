import { createContext, useContext, type ReactNode } from "react";

import { useTheme, type Theme } from "./tokens";

const ThemeContext = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

/** Read the provider theme, falling back to the system scheme outside it. */
export function useAppTheme(): Theme {
  const provided = useContext(ThemeContext);
  const fallback = useTheme();
  return provided ?? fallback;
}
