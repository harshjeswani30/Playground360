import Link from 'next/link';
import type { ReactNode } from 'react';
import { LogoMark } from '@/components/ui/icons';

/**
 * Shell for the unauthenticated routes.
 *
 * A split layout: the form on the left, and on the right a static impression of
 * the product — cream paper, a frame, a sticky note. It sets the visual
 * expectation before sign-in rather than showing a generic marketing panel.
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen">
      <main className="flex w-full flex-col justify-center px-6 py-12 sm:px-12 lg:w-[46%] lg:px-16">
        <div className="mx-auto w-full max-w-sm">
          <Link href="/" className="mb-10 inline-flex items-center gap-2.5">
            <span className="text-[var(--color-accent)]">
              <LogoMark size={26} />
            </span>
            <span className="text-[15px] font-semibold tracking-tight text-[var(--color-ink)]">Playground</span>
          </Link>

          {children}
        </div>
      </main>

      <aside
        className="paper-texture relative hidden overflow-hidden border-l border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] lg:block lg:w-[54%]"
        aria-hidden="true"
      >
        <div className="absolute inset-0 flex items-center justify-center p-16">
          <div className="relative w-full max-w-lg">
            {/* A frame with a student's name — the assigned-region idea (§12). */}
            <div className="rounded-xl border-2 border-[#c9bfae] bg-[var(--color-paper-raised)] p-6 shadow-[var(--shadow-panel)]">
              <div className="mb-1 text-[11px] font-semibold tracking-wide text-[#2f8f83] uppercase">
                Frame 12 · Rahul
              </div>

              <div className="font-[family-name:var(--font-hand)] text-4xl leading-tight text-[var(--color-ink)]">
                Newton&rsquo;s Second Law
              </div>

              <div className="mt-3 font-[family-name:var(--font-mono)] text-2xl text-[var(--color-ink)]">
                F = m × a
              </div>

              <div className="mt-6 flex items-end gap-5">
                <div className="relative">
                  <div className="h-16 w-24 rounded border-2 border-[var(--color-ink)] bg-[#efe6d4]" />
                  <svg className="absolute -bottom-11 left-1/2 -translate-x-1/2" width="20" height="46">
                    <line x1="10" y1="0" x2="10" y2="36" stroke="#c0392b" strokeWidth="2.5" />
                    <path d="M4 34 10 44 16 34" fill="none" stroke="#c0392b" strokeWidth="2.5" />
                  </svg>
                  <span className="absolute -bottom-16 left-1/2 -translate-x-1/2 text-xs font-medium text-[#c0392b]">
                    mg
                  </span>
                </div>

                <svg width="92" height="20" className="mb-6">
                  <line x1="0" y1="10" x2="76" y2="10" stroke="#2f6fb0" strokeWidth="2.5" />
                  <path d="M72 4 82 10 72 16" fill="none" stroke="#2f6fb0" strokeWidth="2.5" />
                </svg>
              </div>

              <div className="mt-16 h-px bg-[var(--color-paper-edge)]" />

              <div className="mt-4 flex items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#3d7fbf] text-[10px] font-semibold text-white">
                  AS
                </span>
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#5f9e58] text-[10px] font-semibold text-white">
                  RV
                </span>
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#c4568f] text-[10px] font-semibold text-white">
                  PN
                </span>
                <span className="ml-1 text-xs text-[var(--color-ink-faint)]">3 people in this playground</span>
              </div>
            </div>

            {/* Sticky note, rotated slightly, overlapping the frame. */}
            <div
              className="absolute -right-8 -bottom-12 w-52 rotate-3 rounded-sm border border-[#e8d183] bg-[#fbe9a8] p-4 shadow-[var(--shadow-float)]"
              style={{ fontFamily: 'var(--font-hand)' }}
            >
              <p className="text-lg leading-snug text-[#3a3222]">
                Acceleration follows the <em>net</em> force — not the largest one.
              </p>
            </div>

            {/* A peer cursor. */}
            <div className="absolute -top-6 right-16 flex items-start gap-1.5">
              <svg width="16" height="20" viewBox="0 0 16 20">
                <path d="M1 1 14 12l-6 1-2 5z" fill="#2f8f83" stroke="#fff" strokeWidth="1.2" />
              </svg>
              <span className="rounded bg-[#2f8f83] px-1.5 py-0.5 text-[10px] font-medium text-white">Priya</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
