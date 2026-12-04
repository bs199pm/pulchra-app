import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const bytes = readFileSync(new URL(import.meta.resolve('@pulchra/standard-library/app-api.schema.json')));
const properties = JSON.parse(bytes).$defs.HandshakeRequest.properties;
export const binding = Object.fromEntries(Object.entries(properties).map(([key,value]) => [key,
  key === 'schema_sha256' ? createHash('sha256').update(bytes).digest('hex') :
  value.const ?? (value.enum?.length === 1 ? value.enum[0] : undefined)]));
// The ordered feature list is part of the exact binding.
binding.required_protocol_features = properties.required_protocol_features.prefixItems.map(item => item.const);
if (Object.values(binding).some(value => value === undefined)) throw new Error('Unrecognized SDK binding schema');
const target = new URL('../src/core/interfaces/sdk-binding.ts', import.meta.url);
const source = '// Generated from the installed standard-library schema by scripts/sdk-binding.mjs.\nexport const SDK_BINDING = ' + JSON.stringify(binding,null,2) + ' as const;\n';
const runtimeTarget = new URL('../src/core/runtime/sdk-binding.mjs', import.meta.url);
const runtimeSource = source.replace(' as const;', ';');
const typesTarget = new URL('../src/core/interfaces/app-api-0.5.d.ts', import.meta.url);
const types = readFileSync(typesTarget, 'utf8');
let updatedTypes = types;
for (const [name, key] of Object.entries({
  APP_API_SCHEMA_SHA256: 'schema_sha256',
  PROTOCOL_PROFILE: 'protocol_profile',
  WIRE_REGISTRY_REVISION: 'wire_registry_revision',
  WIRE_REGISTRY_SHA256: 'wire_registry_sha256',
  STORE_SCHEMA_ROOT_SHA256: 'store_schema_root_sha256',
})) {
  const declaration = new RegExp(`export declare const ${name}: [^;]+;`);
  if (!declaration.test(updatedTypes)) throw new Error(`Unrecognized application binding declaration: ${name}`);
  updatedTypes = updatedTypes.replace(declaration, `export declare const ${name}: ${JSON.stringify(binding[key])};`);
}
if (process.argv.includes('--check')) {
  if (readFileSync(target,'utf8') !== source) throw new Error('Run node scripts/sdk-binding.mjs after updating the SDK');
  if (readFileSync(runtimeTarget,'utf8') !== runtimeSource) throw new Error('Run node scripts/sdk-binding.mjs after updating the SDK');
  if (types !== updatedTypes) throw new Error('Run node scripts/sdk-binding.mjs after updating the SDK');
} else {
  writeFileSync(target,source);
  writeFileSync(runtimeTarget,runtimeSource);
  if (types !== updatedTypes) writeFileSync(typesTarget,updatedTypes);
}

