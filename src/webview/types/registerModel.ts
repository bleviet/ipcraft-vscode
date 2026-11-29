export interface RegisterModel {
  name?: string;
  offset?: number | string;
  __kind?: string;
  count?: number;
  stride?: number;
  selector?: string | null;
  access?: string;
  description?: string;
  registers?: RegisterModel[];
  fields?: unknown[];
  [key: string]: unknown;
}
