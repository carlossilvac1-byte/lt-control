export type Company = { id: string; name: string; tax_id: string | null; kinds: string[]; is_active: boolean };
export type Lot = { id: string; code: string; name: string; contractor_id: string | null };
export type Contact = { name: string; job_title: string; email: string; phone: string };
export type Option = {
  id: string; domain: string; code: string; label: string; stage: string; color: Color; sort_order: number; is_active: boolean; is_system: boolean;
};
export type Color = 'slate' | 'teal' | 'blue' | 'amber' | 'red' | 'green' | 'violet';
export type Project = {
  id: string; code: string; name: string; line_name: string; concessionaire_id: string | null; contractor_id: string | null;
  voltage_kv: number | null; origin: string; destination: string; length_km: number | null; planned_start: string | null;
  planned_end: string | null; status_id: string; crs_epsg: number | null; crs_confirmed_at: string | null; notes: string; version: number;
  updated_at: string; lots: Lot[]; project_contacts: Contact[];
};
export type Profile = { id: string; email: string; full_name: string; status: 'pending' | 'active' | 'blocked'; is_admin: boolean; created_at: string };
export type Role = { id: string; code: string; name: string; description: string };
export type Permission = { code: string; module: string; description: string };
export type Member = { project_id: string; user_id: string; role_id: string };
export type Audit = {
  id: number; occurred_at: string; user_email: string | null; project_id: string | null; table_name: string; record_id: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE'; changed_fields: string[] | null; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null;
};
export type Context = {
  id: string; email: string; full_name: string; status: Profile['status']; is_admin: boolean;
  permissions: Record<string, { role: string; codes: string[] }>;
};
