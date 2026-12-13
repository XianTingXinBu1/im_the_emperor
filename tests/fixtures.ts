import type { TestContext } from 'node:test';
import type { MainlineCall } from '../src/lib/mainline-protocol';
import { defaultMainlineSettings } from '../src/lib/mainline-settings';

export const settings = { ...defaultMainlineSettings, countryName: '景国', userName: '萧明' };
export const initialProfile = { age: 26, lifespan: 80, heightCm: 172, health: 85, status: '初登皇位' };

export function toolCall(name: string, args: object, id = name): MainlineCall {
  return { id, type: 'function', function: { name, arguments: JSON.stringify(args) } };
}

export function replaceGlobal(test: TestContext, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  test.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

export function installSaveStorage(test: TestContext) {
  const data = new Map<string, string>();
  const storage: Storage = {
    get length() { return data.size; },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
    clear: () => data.clear(),
  };
  replaceGlobal(test, 'localStorage', storage);
  replaceGlobal(test, 'navigator', {});
  return storage;
}
