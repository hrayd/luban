import { AsyncLocalStorage } from "node:async_hooks";
import { checkServerIdentity, TLSSocket } from "node:tls";
import { buildConnector, Pool, type EnvHttpProxyAgent } from "undici";
import type { CertificateInfo } from "../../packages/protocol/index.js";
import { Notice } from "./folders.js";

type Scope = {
  origin: string;
  pin?: string;
  allowHttp?: boolean;
  custom?: boolean;
  probe?: boolean;
  certificate?: CertificateInfo;
  error?: string;
};
export const transport = new AsyncLocalStorage<Scope>();

export async function inspectCertificate(url: URL) {
  const scope: Scope = { origin: url.origin, probe: true };
  try {
    await transport.run(scope, () =>
      fetch(url.origin, {
        method: "HEAD",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      }),
    );
  } catch {
    if (scope.error) throw new Notice(scope.error);
    if (scope.certificate) return scope.certificate;
  }
  throw new Notice("无法连接服务器，请检查地址和网络。");
}

const unknownIssuer = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
]);

export const unknownCertificate = "无法验证服务器证书。";
export const changedCertificate = "服务器证书已变更。";

// Keep normal HTTPS verification intact. Only classify local TLS failures,
// never infer certificate trust from provider text or an HTTP response.
export function certificateFailure(error: unknown) {
  const code = (error as { cause?: { code?: string } })?.cause?.code;
  if (code && unknownIssuer.has(code)) return unknownCertificate;
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID")
    return "服务器证书与地址不匹配。";
  if (code === "CERT_HAS_EXPIRED" || code === "CERT_NOT_YET_VALID")
    return "服务器证书已过期或尚未生效。";
}

function verify(socket: TLSSocket, host: string, scope: Scope) {
  const cert = socket.getPeerCertificate();
  const now = Date.now();
  if (!(Date.parse(cert.valid_from) <= now && now <= Date.parse(cert.valid_to)))
    return "服务器证书已过期或尚未生效。";
  if (checkServerIdentity(host, cert)) return "服务器证书与地址不匹配。";
  if (
    !socket.authorized &&
    !unknownIssuer.has(String(socket.authorizationError))
  )
    return "服务器证书无效，请联系管理员。";
  if (scope.probe) {
    scope.certificate = {
      host: new URL(scope.origin).host,
      issuer: String(cert.issuer?.CN || cert.issuer?.O || "未知"),
      expires: new Date(cert.valid_to).toISOString(),
      fingerprint: cert.fingerprint256,
      trusted: socket.authorized,
    };
  } else if (scope.pin !== cert.fingerprint256) return changedCertificate;
}

// Gate the target socket before undici can write headers, including after CONNECT.
// Never relax TLS on the proxy itself or share sockets across trust decisions.
export function guardedOptions(
  url: URL,
  scope: Scope,
): EnvHttpProxyAgent.Options {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const tls = {
    rejectUnauthorized: false,
    maxCachedSessions: 0,
    timeout: 10000,
  };
  return {
    requestTls: tls,
    factory(origin, opts) {
      if (new URL(origin).origin !== scope.origin)
        throw Error("连接地址已改变");
      const tunnel = (opts as { connect?: buildConnector.connector }).connect;
      const connect =
        typeof tunnel === "function" ? tunnel : buildConnector(tls);
      return new Pool(origin, {
        connect(options, done) {
          connect(options, (err, socket) => {
            if (err) return done(err, null);
            try {
              if (!(socket instanceof TLSSocket)) throw Error();
              scope.error = verify(socket, host, scope);
              if (!scope.probe && !scope.error) return done(null, socket);
            } catch {
              scope.error = "无法验证服务器证书。";
            }
            socket.destroy();
            done(Error(scope.error || "握手完成"), null);
          });
        },
      });
    },
  };
}
