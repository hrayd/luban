export type Entry = {
  id: string;
  cwd: string;
  title: string;
  interrupted: boolean;
};
export type Line = { role: string; text: string };
export type Pending = { id: string; command: string; reason: string };
export type View = Entry & {
  messages: Line[];
  running: boolean;
  pending?: Pending;
  error?: string;
};
export type Connection = {
  model: string;
  host: string;
  configured: boolean;
  persistent: boolean;
};
export type State = {
  parent: string;
  history: Entry[];
  view?: View;
  connection: Connection;
};
