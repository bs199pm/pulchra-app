import {describe, it, expect} from 'vitest';
import type {ReportSource} from '@core/interfaces/community-reports-api';
import {reportedMessage, reportedAttachments} from './reported-message';
import {attachmentSpoilerWarning} from '@core/services/attachment-spoilers';
import {forwardedCopyWarning} from '@core/services/forwarded-message';

const id = 'a'.repeat(64), image = 'b'.repeat(64), audio = 'c'.repeat(64);
const source = (): ReportSource => ({target:{kind:'post',id,expected_revision:'1'},channel:id,subject:id,revision:'1',text:'**Original** 😄 https://example.com',
  message:{created_ms:'1000',content_warning:null,attachments:[image,audio],render_links:true,
    link_preview:{url:'https://example.com',title:'Captured preview',description:'Original description',image_attachment_index:0},embed:null}});

describe('reported message presentation', () => {
  it('keeps captured formatting, preview, attachment order and timestamp', () => {
    const snapshot=source(), message=reportedMessage(snapshot)!;
    expect(message.message).toBe(snapshot.text);
    expect(message.createdAtMs).toBe(1000);
    expect(message.linkPreview?.title).toBe('Captured preview');
    expect(message.attachmentIDs).toEqual([`attachment05_${image}`,`attachment05_${audio}`]);
    expect(reportedAttachments(message)).toEqual([`attachment05_${audio}`]);
  });
  it('renders audio-only and attachment reports without inventing text', () => {
    const snapshot=source();snapshot.text='';snapshot.message!.link_preview=null;
    const message=reportedMessage(snapshot)!;
    expect(message.message).toBe('');expect(reportedAttachments(message)).toHaveLength(2);
    snapshot.target={kind:'attachment',post:id,id:audio,expected_revision:'1'};
    snapshot.message!.attachments=[audio];
    expect(reportedMessage(snapshot)?.messageID).toBe(`post05_${id}`);
    expect(reportedAttachments(reportedMessage(snapshot)!)).toEqual([`attachment05_${audio}`]);
  });
  it('does not use live messages when a historical snapshot is unavailable', () => {
    const snapshot=source();delete snapshot.message;expect(reportedMessage(snapshot)).toBeNull();
  });
  it('keeps attachment spoilers on their captured attachment positions', () => {
    const snapshot=source();
    snapshot.message!.content_warning=attachmentSpoilerWarning([image,audio],[audio]);
    expect(reportedMessage(snapshot)?.spoilerAttachmentIDs).toEqual([`attachment05_${audio}`]);
  });
  it('keeps bot embeds inert and excludes their managed images from the attachment gallery', () => {
    const snapshot=source();snapshot.message!.link_preview=null;
    snapshot.message!.embed={tag:'div',text:'Captured card',command:null,arguments:{},attributes:{},styles:{},children:[
      {tag:'img',text:'',command:null,arguments:{},styles:{},children:[],image:{attachment_id:image,alt:'Captured image'}}
    ]};
    expect(reportedMessage(snapshot)?.embed?.attributes?.['inert']).toBe('inert');
    expect(snapshot.message!.embed?.attributes?.['inert']).toBeUndefined();
    expect(reportedAttachments(reportedMessage(snapshot)!)).toEqual([`attachment05_${audio}`]);
  });
  it('preserves forwarded attribution and its attachment spoilers', () => {
    const snapshot=source();
    const origin={userID:`profile05_${id}`,channelID:`channel05_${id}`,messageID:`post05_${id}`,createdAtMs:500,displayName:'Original author'};
    snapshot.message!.content_warning=forwardedCopyWarning(attachmentSpoilerWarning([image,audio],[audio]),origin);
    const message=reportedMessage(snapshot)!;
    expect(message.isForwarded).toBe(true);
    expect(message.forwardSource).toEqual(origin);
    expect(message.spoilerAttachmentIDs).toEqual([`attachment05_${audio}`]);
  });
});
