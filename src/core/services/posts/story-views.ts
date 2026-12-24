import {Injectable} from '@angular/core';

/** Device-local history. Store only story identifiers and their original expiry. */
@Injectable({providedIn:'root'})
export class StoryViews {
  private database?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    return this.database ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('pulchra-story-views', 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('views', {keyPath:['viewer','id']});
        store.createIndex('viewer', 'viewer');
        store.createIndex('expires', 'expires');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async read(viewer: string): Promise<string[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('views', 'readwrite');
      const store = tx.objectStore('views');
      const now = Date.now();
      const expired = store.index('expires').openCursor(IDBKeyRange.upperBound(now));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
      };
      const rows = store.index('viewer').getAll(viewer);
      tx.oncomplete = () => resolve(rows.result.filter(row => row.expires > now).map(row => row.id));
      tx.onabort = () => reject(tx.error);
    });
  }

  async mark(viewer: string, id: string, expires: number): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('views', 'readwrite');
      tx.objectStore('views').put({viewer, id, expires});
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
}
