import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

/**
 * Loads secrets from AWS Secrets Manager into process.env BEFORE the config is
 * parsed, so the rest of the app keeps reading plain env vars (DATABASE_URL,
 * JWT_ACCESS_SECRET, ...) and doesn't know or care where they came from.
 *
 * Only runs when the ARNs are configured (on AWS). Locally nothing happens and
 * .env is used as before.
 *
 *   DB_SECRET_ARN  -> {"username","password"}   + DB_HOST/DB_PORT/DB_NAME -> DATABASE_URL
 *   APP_SECRET_ARN -> {"JWT_ACCESS_SECRET","ORIGIN_VERIFY_SECRET", ...} -> same-named env vars
 *
 * Credentials come from the EC2 instance role (no keys anywhere). Values are
 * never logged.
 */
export async function loadAwsSecrets(env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  const loaded: string[] = [];
  if (!env.DB_SECRET_ARN && !env.APP_SECRET_ARN) return loaded;

  const client = new SecretsManagerClient({ region: env.AWS_REGION });
  const read = async (arn: string): Promise<Record<string, unknown>> => {
    const res = await client.send(new GetSecretValueCommand({ SecretId: arn }));
    if (!res.SecretString) throw new Error(`Secret ${arn} has no string value`);
    return JSON.parse(res.SecretString) as Record<string, unknown>;
  };

  if (env.DB_SECRET_ARN) {
    const { username, password } = await read(env.DB_SECRET_ARN);
    const host = required(env, "DB_HOST");
    const port = env.DB_PORT ?? "5432";
    const db = required(env, "DB_NAME");
    if (typeof username !== "string" || typeof password !== "string") {
      throw new Error("DB secret must contain string 'username' and 'password'");
    }
    // sslmode=require: RDS enforces TLS (rds.force_ssl=1).
    // connection_limit: Prisma's pool per process; 2 instances x 5 stays far
    // below db.t4g.micro's connection limit, leaving room for deploy overlap.
    env.DATABASE_URL =
      `postgresql://${encodeURIComponent(username)}:${encodeURIComponent(password)}@${host}:${port}/${db}` +
      `?schema=public&sslmode=require&connection_limit=5`;
    loaded.push("DATABASE_URL");
  }

  if (env.APP_SECRET_ARN) {
    const values = await read(env.APP_SECRET_ARN);
    for (const [key, value] of Object.entries(values)) {
      // Never let a secret silently override something explicitly configured.
      if (typeof value === "string" && env[key] === undefined) {
        env[key] = value;
        loaded.push(key);
      }
    }
  }
  return loaded;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const v = env[key];
  if (!v) throw new Error(`${key} is required when DB_SECRET_ARN is set`);
  return v;
}
