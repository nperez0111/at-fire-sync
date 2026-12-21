export interface ReadOptions {
  readonly signal?: AbortSignal
}

export interface ScanOptions extends ReadOptions {
  /** Exclusive Sync modification time in Unix seconds. Repeat on every page. */
  readonly after?: number
  /** Opaque continuation bound to snapshot, collection, filter and ordering. */
  readonly cursor?: string
  /** Positive result cap for the entire scan or one page, not a request budget. */
  readonly limit?: number
}

export interface Page<T> {
  readonly items: readonly T[]
  /** Absent at exhaustion. A short page need not be the last. */
  readonly next?: string
}

export interface Row<T> {
  readonly id: string
  /** Sync modification time in Unix seconds, not visit or creation time. */
  readonly modified: number
  readonly sortindex?: number
  readonly value: T
}

/** Storage layer: Sync objects, not raw Space records. Payload may be unencrypted. */
export interface StoredRecord {
  readonly id: string
  readonly modified: number
  readonly sortindex?: number
  readonly payload: string
}

export interface Storage {
  /** Authenticated by the host app. Pin DID, generation, head and expiry cutoff. */
  open(keyId: string, options?: ReadOptions): Promise<Snapshot>
}

export interface Snapshot {
  /** Collection names and last modification times in Unix seconds. */
  readonly collections: ReadonlyMap<string, number>
  readonly did: string
  readonly keyId: string
  readonly revision: string
  /** Live rows in descending (modified, id) order. Never silently change heads. */
  page(collection: string, options?: ScanOptions): Promise<Page<StoredRecord>>
  /** Deduplicate IDs, group by payload page and omit absent/expired IDs. */
  getMany(
    collection: string,
    ids: readonly string[],
    options?: ReadOptions,
  ): Promise<ReadonlyMap<string, StoredRecord>>
  /** Atomically publish all changes only if the account, generation and revision match. */
  commit(batch: ConditionalBatch): Promise<WriteResult>
}

export interface LocalCrypto {
  /** Verify ciphertext HMAC, parse plaintext (default JSON.parse), then check inner/outer IDs. */
  decrypt(
    collection: string,
    record: StoredRecord,
    parse?: (text: string) => unknown,
  ): Promise<unknown>
  /** Encrypt a complete JSON object with a fresh IV. Does not authorize a write. */
  encrypt(
    collection: string,
    value: { readonly id: string; readonly [field: string]: unknown },
  ): Promise<Pick<StoredRecord, 'id' | 'payload'>>
}

export type ImportedRecoveryKey = Awaited<
  ReturnType<typeof import('./crypto.js').importRecoveryKey>
>

export interface ClientOptions extends ReadOptions {
  storage: Storage
  recoveryKey: string | ImportedRecoveryKey
}

export interface Client {
  /** Snapshot metadata, including system collections such as crypto and meta. */
  readonly collections: ReadonlyMap<string, number>
  readonly did: string
  readonly revision: string
  readonly bookmarks: Collection<Bookmark> & BookmarkWrites
  readonly history: WritableCollection<HistoryEntry, HistoryInput>
  readonly tabs: WritableCollection<DeviceTabs, TabsInput & { id: string }, Partial<TabsInput>>
  readonly passwords: WritableCollection<Password, LoginInput>
  readonly forms: WritableCollection<FormEntry, FormInput>
  readonly addresses: WritableCollection<Address, AddressInput>
  readonly creditCards: WritableCollection<CreditCard, CreditCardInput>
  readonly preferences: WritableCollection<Preferences, PreferencesInput>
  readonly extensions: WritableCollection<Extension, ExtensionInput, { enabled: boolean }>
  custom(name: string): WritableCollection<CustomRecord, CustomRecord, JsonObject>
  /** Encrypted Sync collections only. Validate unknown cleartext in the app. */
  collection(name: string): Collection<unknown>
}

export interface WritableCollection<T, Input, Patch = Partial<Input>> extends Collection<T> {
  create(input: Input): Promise<WriteResult>
  update(id: string, patch: Patch): Promise<WriteResult>
  delete(id: string): Promise<WriteResult>
}
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject
export type JsonObject = { readonly [field: string]: JsonValue }
export type CustomRecord = JsonObject & { readonly id: string }
export type FormInput = { name: string; value: string }
export type FormEntry = Other | ({ kind: 'form' } & FormInput)
export type AddressInput = Partial<
  Record<
    | 'name'
    | 'given-name'
    | 'additional-name'
    | 'family-name'
    | 'organization'
    | 'street-address'
    | 'address-level1'
    | 'address-level2'
    | 'address-level3'
    | 'postal-code'
    | 'country'
    | 'tel'
    | 'email',
    string
  >
>
export type CreditCardInput = {
  'cc-name'?: string
  'cc-number': string
  'cc-exp-month': number
  'cc-exp-year': number
  'cc-type'?: string
  'cc-label'?: string
}
export type Address = Other | { kind: 'address'; entry: AddressInput }
export type CreditCard = Other | { kind: 'creditCard'; entry: CreditCardInput }
export type PreferencesInput = { value: Readonly<Record<string, boolean | string | number | null>> }
export type Preferences = Other | ({ kind: 'preferences' } & PreferencesInput)
export type ExtensionInput = { addonID: string; enabled: boolean }
export type Extension =
  | Other
  | ({ kind: 'extension'; applicationID: string; source: string } & ExtensionInput)
export type LoginInput = {
  hostname: string
  username: string
  password: string
  formSubmitURL?: string | null
  httpRealm?: string | null
  usernameField?: string
  passwordField?: string
}
export type HistoryInput = Omit<Extract<HistoryEntry, { kind: 'history' }>, 'kind'>
export type TabsInput = Omit<Extract<DeviceTabs, { kind: 'tabs' }>, 'kind'>

export interface CollectionScanOptions extends ScanOptions {
  readonly pageSize?: number
  /** Rows to decrypt together per pull (1–8, default 1). */
  readonly concurrency?: number
  /** Skip individual decryption or decoding failures. By default the scan throws. */
  readonly onUnreadable?: (id: string) => void
}

export interface Collection<T> {
  /** Pull pages lazily, newest first. Stop scheduling work on break or abort. */
  scan(options?: CollectionScanOptions): AsyncIterable<Row<T>>
  page(options?: ScanOptions): Promise<Page<Row<T>>>
  get(id: string, options?: ReadOptions): Promise<Row<T> | undefined>
  getMany(ids: readonly string[], options?: ReadOptions): Promise<ReadonlyMap<string, Row<T>>>
}

/** Provisional decoded views. Unknown variants are read-only, not tombstones. */
export type Other = { readonly kind: 'deleted' } | { readonly kind: 'unsupported' }
export type LinkBookmark = {
  /** Firefox creation time in milliseconds, when available. */
  readonly dateAdded?: number
  readonly kind: 'bookmark'
  readonly parentId: string
  readonly title: string
  readonly url: string
}
export type Bookmark =
  | LinkBookmark
  | Other
  | {
      readonly kind: 'folder'
      readonly parentId?: string
      readonly title: string
      readonly children: readonly string[]
    }
  | { readonly kind: 'separator'; readonly parentId: string }
export type HistoryEntry =
  | Other
  | {
      readonly kind: 'history'
      readonly url: string
      readonly title?: string
      readonly visits: readonly { readonly dateMicros: number; readonly type: number }[]
    }
export type DeviceTabs =
  | Other
  | {
      readonly kind: 'tabs'
      readonly clientName: string
      readonly tabs: readonly {
        readonly title: string
        readonly urlHistory: readonly string[]
        readonly lastUsed?: number
        readonly icon?: string | null
        readonly pinned?: boolean
        readonly inactive?: boolean
        readonly index?: number
        readonly windowId?: string
        readonly tabGroupId?: string
      }[]
    }
export type Password = Other | ({ readonly kind: 'password' } & Readonly<LoginInput>)

export interface BookmarkLocation {
  readonly parentId: string
  /** Zero-based final index. Omit to append. */
  readonly position?: number
}

/** Commands against this client's pinned revision. Reopen after commit. */
export interface BookmarkWrites {
  create(link: BookmarkLocation & Pick<LinkBookmark, 'title' | 'url'>): Promise<WriteResult>
  createFolder(folder: BookmarkLocation & { title: string }): Promise<WriteResult>
  createSeparator(location: BookmarkLocation): Promise<WriteResult>
  /** Replace the order of all existing child IDs without changing membership. */
  reorder(parentId: string, children: readonly string[]): Promise<WriteResult>
  move(id: string, destination: BookmarkLocation): Promise<WriteResult>
  update(
    id: string,
    patch: { title: string; url?: string } | { url: string; title?: string },
  ): Promise<WriteResult>
  /** Remove a link, separator or empty user folder. */
  delete(id: string): Promise<WriteResult>
}

/** @internal */
export const sealed = Symbol('encrypted batch')
/** SDK-produced encrypted replacements, including parent changes and tombstones. */
export interface ConditionalBatch {
  readonly [sealed]: true
  readonly did: string
  readonly keyId: string
  readonly ifRevision: string
  readonly collection: string
  readonly targetId: string
  readonly records: readonly (Pick<StoredRecord, 'id' | 'payload'> & { readonly ttl?: number })[]
}

export type WriteResult =
  | { readonly status: 'committed'; readonly id: string }
  | { readonly status: 'conflict' }
  | { readonly status: 'unknown' }
