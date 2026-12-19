import type {
  BillKindCreate,
  BillKindUpdate,
  FlatCreate,
  FlatUpdate,
  MeterCreate,
  MeterReplace,
  MeterUpdate,
  MeUpdate,
  ReadMeter,
  UserUpdate,
  ServiceCreate,
  ServiceUpdate,
  TariffCreate,
  EntryCreate,
  EntryUpdate,
  EntryPaid,
} from "../shared/schemas.ts";
import type { ImportResult } from "../shared/backup.ts";
import type { ApiError, BillKind, Entry, EntrySaved, Flat, FlatService, FlatStats, Meter, MeterReading, OverviewStats, PreviousValues, Recalculated, Tariff, User } from "../shared/types.ts";

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: ApiError & Record<string, unknown>;
  constructor(status: number, body: ApiError & Record<string, unknown>) {
    super(body.error);
    this.status = status;
    this.code = body.error;
    this.body = body;
  }
  /** Field-level problems from a 400 validation_error. */
  get issues(): { path: string; code: string }[] {
    return Array.isArray(this.body.issues) ? (this.body.issues as { path: string; code: string }[]) : [];
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiRequestError(0, { error: "network_error" });
  }
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({ error: "server_error" }))) as ApiError & Record<string, unknown>;
    throw new ApiRequestError(res.status, errBody);
  }
  return res;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

const get = <T>(path: string) => request<T>("GET", path);
const post = <T>(path: string, body: unknown) => request<T>("POST", path, body);
const patch = <T>(path: string, body: unknown) => request<T>("PATCH", path, body);

export const api = {
  me: () => get<User>("/me"),
  updateMe: (b: MeUpdate) => patch<User>("/me", b),
  users: () => get<User[]>("/users"),
  updateUser: (id: number, b: UserUpdate) => patch<User>(`/users/${id}`, b),

  billKinds: (includeArchived = false) => get<BillKind[]>(`/bill-kinds${includeArchived ? "?include_archived=1" : ""}`),
  createBillKind: (b: BillKindCreate) => post<BillKind>("/bill-kinds", b),
  updateBillKind: (id: number, b: BillKindUpdate) => patch<BillKind>(`/bill-kinds/${id}`, b),

  flats: (includeArchived = false) => get<Flat[]>(`/flats${includeArchived ? "?include_archived=1" : ""}`),
  flat: (id: number) => get<Flat>(`/flats/${id}`),
  createFlat: (b: FlatCreate) => post<Flat>("/flats", b),
  updateFlat: (id: number, b: FlatUpdate) => patch<Flat>(`/flats/${id}`, b),
  flatServices: (flatId: number) => get<FlatService[]>(`/flats/${flatId}/services`),

  createService: (b: ServiceCreate) => post<FlatService>("/services", b),
  updateService: (id: number, b: ServiceUpdate) => patch<FlatService>(`/services/${id}`, b),

  createMeter: (b: MeterCreate) => post<Meter>("/meters", b),
  updateMeter: (id: number, b: MeterUpdate) => patch<Meter>(`/meters/${id}`, b),
  replaceMeter: (id: number, b: MeterReplace) => post<{ old: Meter; new: Meter }>(`/meters/${id}/replace`, b),

  createTariff: (b: TariffCreate) => post<Tariff>("/tariffs", b),
  deleteTariff: (id: number) => request<void>("DELETE", `/tariffs/${id}`),

  entries: (flatId: number, year?: number) => get<Entry[]>(`/entries?flat_id=${flatId}${year ? `&year=${year}` : ""}`),
  previous: (serviceId: number, date: string, entryId?: number) =>
    get<PreviousValues>(`/services/${serviceId}/previous?date=${date}${entryId ? `&entry_id=${entryId}` : ""}`),
  createEntry: (b: EntryCreate) => post<EntrySaved>("/entries", b),
  updateEntry: (id: number, b: EntryUpdate) => patch<EntrySaved>(`/entries/${id}`, b),
  setPaid: (id: number, b: EntryPaid) => patch<Entry>(`/entries/${id}/paid`, b),
  overviewStats: (year: number, month: number) => get<OverviewStats>(`/stats/overview?year=${year}&month=${month}`),
  flatStats: (flatId: number, year: number) => get<FlatStats>(`/stats/flat/${flatId}?year=${year}`),
  readMeter: (b: ReadMeter) => post<MeterReading>("/ai/read-meter", b),
  /** The backup ZIP and the file name the server suggests. */
  exportBackup: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await send("/export.zip");
    const filename = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "homeiq-backup.zip";
    return { blob: await res.blob(), filename };
  },
  importBackup: async (file: File): Promise<ImportResult> =>
    (await send("/import", { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file })).json() as Promise<ImportResult>,
  deleteEntry: (id: number) => request<{ recalculated: Recalculated[] }>("DELETE", `/entries/${id}`),
};
