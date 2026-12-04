export function centralHost(): ReturnType<typeof import('@pulchra/standard-library/browser').connectCentralHost>;
export function prepareBrowserHost(): Promise<void>;
export function hostCredentials(): {endpoint:string;token:string}|undefined;
