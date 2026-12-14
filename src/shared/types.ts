// Types shared by the Worker (API) and the React app.

export type Locale = "uk" | "en";
export type FontScale = 100 | 125 | 150;

export interface User {
  id: number;
  email: string;
  display_name: string;
  locale: Locale;
  font_scale: FontScale;
}

/** Every API error has this shape; `error` is a stable code the UI translates. */
export interface ApiError {
  error: string;
}
