"use client";

import { useI18n } from "@/lib/i18n/context";
import { homeUrl } from "@/lib/i18n/config";

/**
 * PREPIX, as artwork.
 *
 * Ported from the marketing site's `design-system/brand.tsx`, with the same
 * single edit that file makes: every `fill` is `currentColor`.
 *
 * That is the whole point. `public/prepix-*.svg` are hardcoded `fill="white"`,
 * so loading them through `<Image>` — which is what this app did — makes the
 * logo the one element that ignores the colour scheme. It was invisible the
 * moment these pages gained a light mode.
 *
 * REGENERATE from the site's copy, do not redraw. The viewBoxes are the
 * artwork's MEASURED `getBBox()` bounds rather than the numbers in the files,
 * which carry generous padding — see the site's file for the full reasoning
 * and for why the lockup composes the two marks instead of using
 * `prepix-logo.svg`.
 */

type MarkProps = { className?: string; title?: string };

/** `public/prepix-symbol.svg`, trimmed to ink. */
export function PrepixSymbol({ className, title }: MarkProps) {
  return (
    <svg
      aria-hidden={title ? undefined : 'true'}
      className={className}
      fill="none"
      focusable="false"
      role={title ? 'img' : undefined}
      viewBox="0 0 22.69 19.55"
      xmlns="http://www.w3.org/2000/svg"
    >
      {title ? <title>{title}</title> : null}
      <path d="M3.31467 0L0 3.31466V12.7493H4.53733V4.53733H16.072V0H3.31467Z" fill="currentColor"/>
      <path d="M19.3733 19.5462L22.688 16.2315V6.79688H18.1506V15.0089H6.61597V19.5462H19.3733Z" fill="currentColor"/>
    </svg>
  );
}

/** `public/prepix-wordmark.svg`, trimmed to ink. Every glyph is a capital, so
 *  the trimmed box IS the cap box and a CSS height here is a cap height. */
export function Wordmark({ className, title }: MarkProps) {
  return (
    <svg
      aria-hidden={title ? undefined : 'true'}
      className={className}
      fill="none"
      focusable="false"
      role={title ? 'img' : undefined}
      viewBox="51.44 39.15 99.27 21.73"
      xmlns="http://www.w3.org/2000/svg"
    >
      {title ? <title>{title}</title> : null}
      <path d="m 0,0 c -0.024,1.276 -0.855,2.221 -2.131,2.335 -0.696,0.063 -1.414,0.036 -2.145,0.031 l 0.002,-4.86 c 0.763,0.002 1.452,-0.024 2.132,0.034 C -0.815,-2.346 0.025,-1.331 0,0 M 2.896,-1.801 C 2.2,-4.115 0.122,-5.261 -2.229,-5.267 l -2.045,-0.006 -0.003,-5.868 -3.113,-10e-4 -0.002,16.288 5.351,-0.001 c 0.773,0 1.476,-0.152 2.18,-0.414 2.612,-1.042 3.519,-3.999 2.757,-6.532" fill="currentColor" transform="matrix(1.3333333,0,0,-1.3333333,61.294133,46.0112)"/>
      <path d="m 0,0 c 0.581,0.914 0.573,2.043 0.01,2.934 -1.004,1.295 -2.607,0.89 -4.087,0.95 l 0.002,-4.818 2.172,0.014 C -1.154,-0.915 -0.474,-0.594 0,0 m 3.569,-8.203 0.023,-1.421 -2.799,-0.002 -3.408,5.899 -1.46,0.011 -0.002,-5.909 -3.113,-10e-4 -0.002,16.289 5.608,-0.002 c 0.774,0 1.48,-0.156 2.181,-0.42 C 1.917,5.699 2.885,4.65 3.319,3.284 4.057,0.767 3.304,-2.079 0.686,-3.219 Z" fill="currentColor" transform="matrix(1.3333333,0,0,-1.3333333,78.310667,48.0332)"/>
      <path d="M 0,0 -5.616,-0.004 V -4.019 H 1.273 L 1.28,-6.791 -8.736,-6.792 -8.735,9.496 1.273,9.497 1.279,6.724 -5.615,6.721 -5.618,2.775 -0.005,2.77 Z" fill="currentColor" transform="matrix(1.3333333,0,0,-1.3333333,98.5108,51.8104)"/>
      <path d="m 0,0 c -0.024,1.276 -0.855,2.221 -2.131,2.335 -0.696,0.063 -1.414,0.036 -2.145,0.031 l 0.002,-4.86 c 0.763,0.002 1.452,-0.024 2.132,0.034 C -0.815,-2.347 0.025,-1.331 0,0 M 2.896,-1.801 C 2.2,-4.115 0.122,-5.261 -2.229,-5.267 l -2.044,-0.006 -0.004,-5.868 -3.113,-10e-4 -0.002,16.288 5.351,-0.001 c 0.773,0 1.476,-0.152 2.18,-0.414 2.612,-1.042 3.519,-3.998 2.757,-6.532" fill="currentColor" transform="matrix(1.3333333,0,0,-1.3333333,113.91693,46.0112)"/>
      <path d="m 0,0 -9.057,-0.001 -10e-4,2.77 2.969,0.006 V 13.51 l -2.968,0.006 v 2.772 h 9.054 V 13.516 L -2.97,13.51 V 2.773 l 2.964,-0.002 z" fill="currentColor" transform="matrix(1.3333333,0,0,-1.3333333,131.97613,60.865333)"/>
      <path d="m 0,0 -2.777,-0.005 -2.304,6.847 -1.414,0.007 -2.346,-6.848 -2.778,-0.002 0.002,1.392 2.498,6.822 -2.493,6.674 -0.004,1.4 2.561,-0.003 2.559,-6.801 1.417,0.005 2.51,6.793 2.561,0.008 0.006,-1.38 -2.499,-6.696 2.485,-6.789 z" fill="currentColor" transform="matrix(1.3333333,0,0,-1.3333333,150.71147,60.863867)"/>
    </svg>
  );
}

/**
 * Symbol + wordmark at the site's proportions — a 20px symbol beside 16px
 * type, with an 8px gap. Those three numbers are the site's `brand` tokens;
 * matching them is what makes the header here read as the same product as the
 * header there.
 */
export function Lockup({ className, title = "Prepix" }: MarkProps) {
  return (
    <span
      aria-label={title}
      className={["inline-flex items-center gap-2 text-foreground", className ?? ""]
        .filter(Boolean)
        .join(" ")}
      role="img"
    >
      <PrepixSymbol className="h-5 w-auto" />
      <Wordmark className="h-4 w-auto" />
    </span>
  );
}

/** The lockup as a link to the homepage, in the reader's language. Every
 *  logo on the dashboard goes there, the same as the site's own header. */
export function HomeLockup({ className }: { className?: string }) {
  const { lang } = useI18n();
  return (
    <a href={homeUrl(lang)} aria-label="Prepix" className="flex items-center">
      <Lockup className={className} />
    </a>
  );
}
