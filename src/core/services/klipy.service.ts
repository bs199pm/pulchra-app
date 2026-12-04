import { Injectable, inject } from '@angular/core';
import { from } from 'rxjs';

import { ApiService } from './api.service';

export interface KlipyGifSearchOptions {
  page?: number;
  perPage?: number;
  customerID?: string;
  locale?: string;
}

@Injectable({
  providedIn: 'root',
})
export class KlipyService {
  private readonly apiService = inject(ApiService);

  searchGifs(query: string, options: KlipyGifSearchOptions = {}) {
    const trimmedQuery = query.trim();

    return from(this.apiService.get<unknown>('/klipy/gifs/search', {
      query: {
        q: trimmedQuery,
        page: options.page ?? 1,
        per_page: options.perPage ?? 24,
        customer_id: this.getCustomerID(options.customerID),
        locale: options.locale
      }
    }));
  }

  getTrendingGifs(options: KlipyGifSearchOptions = {}) {
    return from(this.apiService.get<unknown>('/klipy/gifs/trending', {
      query: {
        page: options.page ?? 1,
        per_page: options.perPage ?? 24,
        customer_id: this.getCustomerID(options.customerID),
        locale: options.locale
      }
    }));
  }

  getGifCategories(locale = 'US') {
    return from(this.apiService.get<unknown>('/klipy/gifs/categories', {
      query: { locale }
    }));
  }

  getRecentGifs(customerID?: string, page = 1, perPage = 24) {
    const resolvedCustomerID = this.getCustomerID(customerID);

    return from(this.apiService.get<unknown>(
      `/klipy/gifs/recent/${encodeURIComponent(resolvedCustomerID)}`,
      {
        query: {
          page,
          per_page: perPage
        }
      }
    ));
  }

  getGifsBySlugs(slugs: string[]) {
    return from(this.apiService.get<unknown>('/klipy/gifs/items', {
      query: { slugs: slugs.join(',') }
    }));
  }

  shareGif(slug: string) {
    return from(this.apiService.post<unknown>(
      `/klipy/gifs/${encodeURIComponent(slug)}/share`,
      {}
    ));
  }

  reportGif(slug: string) {
    return from(this.apiService.post<unknown>(
      `/klipy/gifs/${encodeURIComponent(slug)}/report`,
      {}
    ));
  }

  removeRecentGif(slug: string, customerID?: string) {
    const resolvedCustomerID = this.getCustomerID(customerID);

    return from(this.apiService.delete<unknown>(
      `/klipy/gifs/recent/${encodeURIComponent(resolvedCustomerID)}`,
      {
        query: { slug }
      }
    ));
  }

  private getCustomerID(customerID?: string): string {
    const trimmedCustomerID = customerID?.trim();

    if (trimmedCustomerID) {
      return trimmedCustomerID;
    }

    // The native GIF adapter resolves this alias in the authenticated account.
    // Browser persistence must not assign or retain a separate account identity.
    return 'account';
  }
}
