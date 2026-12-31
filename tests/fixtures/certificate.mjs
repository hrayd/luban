import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export function certificate(dir, ip = "127.0.0.1") {
  const file = (name) => join(dir, name);
  writeFileSync(
    file("tls.cnf"),
    `[req]
prompt=no
distinguished_name=dn
x509_extensions=extensions
[dn]
CN=Example Internal
[extensions]
subjectAltName=IP:${ip}
`,
  );
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "2",
      "-config",
      file("tls.cnf"),
      "-keyout",
      file("key.pem"),
      "-out",
      file("cert.pem"),
    ],
    { stdio: "ignore" },
  );
  return {
    key: readFileSync(file("key.pem")),
    cert: readFileSync(file("cert.pem")),
  };
}
