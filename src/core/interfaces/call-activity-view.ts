/** Activity document backed by the authenticated central call connection. */
export interface CallActivity {
  readonly page: {readonly title: string; readonly html: string; readonly metadata?: {readonly name: string; readonly icon: string}} | null;
  request(method: string, args?: unknown): Promise<unknown>;
  resource(path: string): Promise<unknown>;
  onEvent(listener: (name: string, value: unknown) => void): () => void;
  close(): void;
}
