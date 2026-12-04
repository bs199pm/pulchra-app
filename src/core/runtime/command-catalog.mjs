// Catalogs are read through the authenticated central host when the composer
// mounts or its command menu reopens. There is no legacy peer event stream.
export async function streamCommandCatalog(channelId, signal, changed, unavailable) {
  if(signal.aborted)return;
  if(!/^scope_[a-z2-7]{51}[aq]$/.test(channelId)){unavailable();return;}
  changed();
}
