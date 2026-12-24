'use strict';

/**
 * Loads the app's settings.
 *
 * - On your laptop (CONFIG_SOURCE=env, the default) values come from a local
 *   .env file, which is git-ignored.
 * - On EC2 (CONFIG_SOURCE=ssm) values come from AWS Systems Manager Parameter
 *   Store under /campuscircle/. The instance role supplies temporary
 *   credentials, so no access keys or passwords live in code or user-data.
 */
const path = require('path');

const PARAM_PREFIX = '/campuscircle/';

// Parameter Store name (after the prefix) -> setting name.
// The instance role may read only the names it was granted, and asking for any
// other name fails with AccessDeniedException, so list only parameters that exist.
// The database port is not stored there: loadConfig() falls back to 3306.
const PARAMS = {
  'db/host': 'DB_HOST',
  'db/name': 'DB_NAME',
  'db/user': 'DB_USER',
  'db/password': 'DB_PASSWORD', // SecureString
  's3/bucket': 'S3_BUCKET',
  'session/secret': 'SESSION_SECRET', // SecureString
};

/** A setting is missing or cannot be read. Its message may be logged, so it never contains a value. */
class SettingsError extends Error {}

async function loadFromParameterStore(region) {
  const { SSMClient, GetParameterCommand } = require('@aws-sdk/client-ssm');
  const client = new SSMClient({ region });
  const values = {};

  for (const [suffix, key] of Object.entries(PARAMS)) {
    const Name = PARAM_PREFIX + suffix;
    try {
      const res = await client.send(new GetParameterCommand({ Name, WithDecryption: true }));
      values[key] = res.Parameter.Value;
    } catch (err) {
      throw new SettingsError(`Could not read ${Name} from Parameter Store: ${err.code || err.name}`);
    }
  }
  return values;
}

async function loadConfig() {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

  const source = (process.env.CONFIG_SOURCE || 'env').toLowerCase();
  const region = process.env.AWS_REGION || 'ap-southeast-1';

  const raw = { ...process.env };
  if (source === 'ssm') {
    Object.assign(raw, await loadFromParameterStore(region));
  } else if (source !== 'env') {
    throw new SettingsError('CONFIG_SOURCE must be "env" or "ssm"');
  }

  const required = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD', 'SESSION_SECRET'];
  const missing = required.filter((k) => !raw[k]);
  if (missing.length) {
    throw new SettingsError(`Missing settings: ${missing.join(', ')} (source: ${source})`);
  }

  // RDS connections use TLS by default on AWS; locally it is off unless asked for.
  const sslDefault = source === 'ssm' ? 'true' : 'false';

  return {
    source,
    region,
    port: Number(raw.PORT || 3000),
    db: {
      host: raw.DB_HOST,
      port: Number(raw.DB_PORT || 3306),
      database: raw.DB_NAME,
      user: raw.DB_USER,
      password: raw.DB_PASSWORD,
      ssl: String(raw.DB_SSL ?? sslDefault).toLowerCase() === 'true',
    },
    s3Bucket: raw.S3_BUCKET || null,
    sessionSecret: raw.SESSION_SECRET,
  };
}

module.exports = { loadConfig, SettingsError, PARAM_PREFIX, PARAMS };
