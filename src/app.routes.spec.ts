import {routes} from './app.routes';

describe('community creation navigation', () => {
  const guard = routes.find(route => route.path === 'create-community')!.canDeactivate![0] as
    (component: {canLeave(): boolean} | null) => boolean;

  it('allows navigation after the protected outlet has unmounted', () => {
    expect(guard(null)).toBe(true);
  });

  it('retains the active creation screen leave decision', () => {
    expect(guard({canLeave: () => false})).toBe(false);
    expect(guard({canLeave: () => true})).toBe(true);
  });
});
