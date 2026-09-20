/**
 * Stub for the `server-only` guard package under vitest.
 *
 * Next implements `import 'server-only'` as a build-time check; in a plain
 * Node test runner the specifier does not resolve, so the vitest config aliases
 * it here. The module does nothing — the guard it stands for is enforced by the
 * Next compiler, not at runtime.
 */
export {};
