import {Injectable} from '@angular/core';
import type {FeedRanking} from '@core/services/posts/post.service';

/** Local display preference only. Posts and audience decisions stay with the host. */
@Injectable({providedIn:'root'})
export class FeedPreferences {
  private database?: Promise<IDBDatabase>;

  private open(): Promise<IDBDatabase> {
    return this.database ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('pulchra-feed-preferences', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('rankings');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async read(account: string): Promise<unknown> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db.transaction('rankings').objectStore('rankings').get(account);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async save(account: string, ranking: FeedRanking): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('rankings', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore('rankings').put(ranking, account);
    });
  }
}
