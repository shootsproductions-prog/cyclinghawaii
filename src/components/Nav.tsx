"use client";

import { useState, useEffect } from "react";
import Image from "next/image";

// `href` is an absolute path. Top nav kept short — the logo on the left
// is the home link, so no "Home" entry is needed. Social and secondary
// links live in the Footer.
//
// Rebuilt in the Oct 2026 solo-journal pivot: dropped Home, Store, /club.
// Renamed Log → Dispatch to match the Laura branding.
const links: { href: string; label: string }[] = [
  { href: "/rides", label: "Rides" },
  { href: "/log", label: "Dispatch" },
  { href: "/events", label: "Events" },
  // Static browser-only app in public/fit (plain <a>, full page load — not a Next route).
  { href: "/fit", label: "Bike Fit" },
  { href: "/about", label: "About" },
];

// `slot` is rendered between the link list and the burger button. We use
// it to inject the server-rendered <NavAuth /> from the root layout so
// this client component can stay client-side without pulling auth() in.
export default function Nav({ slot }: { slot?: React.ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 50);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  return (
    <nav
      className={`fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-6 py-4 transition-all duration-300 ${
        scrolled
          ? "bg-bg/95 backdrop-blur-xl shadow-sm border-b border-border"
          : "bg-bg/80 backdrop-blur-sm"
      }`}
    >
      <a href="/" className="flex items-center gap-3 no-underline">
        <Image
          src="/logo-orange.png"
          alt="Cycling Hawaii"
          width={32}
          height={32}
          className="rounded-full"
          title="Aloha 🤙"
        />
        <span className="font-[family-name:var(--font-space-grotesk)] text-lg font-bold tracking-tight text-text">
          CYCLING<span className="text-strava">HAWAII</span>
        </span>
      </a>

      <ul
        className={`flex list-none gap-8 md:flex ${
          menuOpen
            ? "fixed top-0 right-0 h-screen w-64 flex-col gap-6 bg-bg/98 backdrop-blur-2xl pt-20 px-8 z-50 shadow-xl border-l border-border"
            : "max-md:hidden"
        }`}
      >
        {links.map((link) => (
          <li key={link.href}>
            <a
              href={link.href}
              onClick={() => setMenuOpen(false)}
              className="text-mist text-sm font-medium uppercase tracking-widest no-underline transition-colors hover:text-text"
            >
              {link.label}
            </a>
          </li>
        ))}
      </ul>

      {slot && <div className="ml-4 hidden md:flex items-center">{slot}</div>}

      <button
        onClick={() => setMenuOpen(!menuOpen)}
        className="relative z-[51] flex flex-col gap-[5px] bg-transparent border-none cursor-pointer p-2 md:hidden"
        aria-label="Menu"
      >
        <span
          className={`block h-0.5 w-[22px] bg-text transition-all ${
            menuOpen ? "rotate-45 translate-y-[7px]" : ""
          }`}
        />
        <span
          className={`block h-0.5 w-[22px] bg-text transition-all ${
            menuOpen ? "opacity-0" : ""
          }`}
        />
        <span
          className={`block h-0.5 w-[22px] bg-text transition-all ${
            menuOpen ? "-rotate-45 -translate-y-[7px]" : ""
          }`}
        />
      </button>
    </nav>
  );
}
