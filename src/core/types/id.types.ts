// shared/types/id.types.ts
import { Brand } from './brand.types';

export type UUID = Brand<string, string>;
export type UUIDv4 = Brand<string, 'uuid-v4'>;
export type UUIDv7 = Brand<string, 'uuid-v7'>;
export type UserID = UUID;
