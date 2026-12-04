import {originalContentWarning} from './forwarded-message';

const prefix = 'pulchra:profile-post:';
const ownerPattern = /^pid_[a-z2-7]{51}[aq]$/;
const postPattern = /^op_[a-z2-7]{51}[aq]$/;
/** A reference only: the embed still authorizes and loads the original post. */
export function sharedProfilePostWarning(ownerID: string, postID: string): string {
  if (!ownerPattern.test(ownerID) || !postPattern.test(postID)) throw new Error('Invalid shared post.');
  return prefix + JSON.stringify([ownerID, postID]);
}
export function readSharedProfilePost(warning?: string | null): {ownerID: string; postID: string} | null {
  const value = originalContentWarning(warning);
  if (!value?.startsWith(prefix) || value.length > 512) return null;
  try {
    const ids: unknown = JSON.parse(value.slice(prefix.length));
    return Array.isArray(ids) && ids.length === 2 && typeof ids[0] === 'string' && typeof ids[1] === 'string'
      && ownerPattern.test(ids[0]) && postPattern.test(ids[1]) ? {ownerID: ids[0], postID: ids[1]} : null;
  } catch { return null; }
}

const messagePrefix = 'pulchra:profile-post-message:v1:';
/** Application presentation inside the ordinary host-encrypted message body. */
export function sharedPostMessage(ownerID:string,postID:string,text:string):string {
  sharedProfilePostWarning(ownerID,postID);
  return messagePrefix+JSON.stringify({ownerID,postID,text});
}
export function readSharedPostMessage(text:string):{ownerID:string;postID:string;text:string}|null {
  if(!text.startsWith(messagePrefix)||text.length>16384)return null;
  try{const value=JSON.parse(text.slice(messagePrefix.length));
    return value&&Object.keys(value).length===3&&typeof value.text==='string'&&ownerPattern.test(value.ownerID)&&postPattern.test(value.postID)?value:null;
  }catch{return null;}
}
