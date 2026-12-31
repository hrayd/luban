export type Entry = {
  usage?: { context?: number; window?: number; total?: number; cost?: number };
  id: string;
  connectionId?: string;
  modelId?: string;
  cwd: string;
  status?: string;
  running?: boolean;
  title: string;
  titleGeneratedAt?: number;
  interrupted: boolean;
};
export type RunReview = {
  note?: string;
  summary: string;
  warnings: string[];
  details?: string[];
  files: {
    path: string;
    actions: string[];
    diffs: string[];
    status?: string;
    deleted?: boolean;
  }[];
  commands: { command: string; result: string; anchor?: string }[];
};
export type LineAttachment =
  | {
      kind: "image";
      mimeType: "image/png" | "image/jpeg";
      data: string;
    }
  | { kind: "file"; name: string };
export type Line = {
  commentary?: boolean;
  completed?: boolean;
  elapsedMs?: number;
  anchor?: string;
  review?: RunReview;
  outcome?: string;
  /** 恢复草稿时只回填原输入，不重复发送 Pi 追加的文本。 */
  restoreLength?: number;
  attachments?: LineAttachment[];
  role: string;
  text: string;
  tool?: string;
  input?: string;
  file?: string;
  diff?: string;
  written?: string;
  exit?: number;
  truncated?: boolean;
};
export type View = Entry & {
  checkCertificate?: boolean;
  goalId?: string;
  planning?: boolean;
  permission?: ComposerMode["permission"];
  planId?: string;
  projectNote?: string;
  unavailable: boolean;
  messages: Line[];
  runId?: string;
  queued?: readonly string[];
  unsent?: { runId: string; texts: string[] };
  stopping?: boolean;
  compacting?: boolean;
  activity?: string;
  startedAt?: number;
  running: boolean;
  error?: string;
};
export type CertificateInfo = {
  host: string;
  issuer: string;
  expires: string;
  fingerprint: string;
  trusted: boolean;
};
export type Config = {
  allowHttp?: boolean;
  pin?: string;
  provider: string;
  model: string;
  baseUrl: string;
  api?: string;
  name?: string;
  vision?: boolean;
  tools?: boolean;
};
export type Provider = { source: string; provider: string; host: string };
export type ModelOption = {
  id: string;
  vision?: boolean;
  context?: number;
  output?: number;
};
export type ThinkingLevel =
  "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type Preset = {
  allowHttp?: boolean;
  pin?: string;
  secure?: boolean;
  thinking?: ThinkingLevel;
  thinkingOverridden?: boolean;
  levels?: ThinkingLevel[];
  lastRequest?: string;
  usedTools?: boolean;
  usedImage?: boolean;
  group?: string;
  id?: string;
  source: string;
  vision?: boolean;
  tools?: boolean;
  api?: string;
  provider: string;
  model: string;
  host: string;
};
export type Connection = Preset & {
  choices: Preset[];

  configured: boolean;
  persistent: boolean;
};
export type State = {
  cli?: string;
  webTipDismissed?: boolean;
  desktopTipDismissed?: boolean;
  theme?: "dark" | "light";
  projects: { id: string; cwd: string; trusted?: boolean }[];
  warning?: string;
  temporaryAddress?: string;
  parent: string;
  history: Entry[];
  view?: View;
  connection: Connection;
};

export type Picture = { mimeType: "image/png" | "image/jpeg"; data: string };
export type MaterialRequest =
  | { action: "choose" }
  | { action: "read"; selection: string }
  | { action: "paste"; name: string; data: string }
  | { action: "open"; token: string }
  | { action: "open-file"; path: string };
export type MaterialResult = {
  error?: string;
  selections?: string[];
  name?: string;
  token?: string;
  picture?: Picture;
  text?: string;
  binary?: string;
  thumbnail?: string;
};


export type ComposerMode = {
  plan?: boolean;
  permission?: "standard" | "read" | "none";
  goal?: boolean;
  goalId?: string;
};

export type ProjectItem = { path: string; directory: boolean };

export type WebTarget = {
  session?: string;
  project?: string;
  drafts?: boolean;
};
