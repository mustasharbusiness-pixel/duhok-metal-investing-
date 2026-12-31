import type { Metadata } from "next";
import { Cairo, Geist, Geist_Mono } from "next/font/google";
import { LanguageProvider, LanguageSwitcher } from "@/lib/i18n";
import { ThemeProvider, ThemeSwitcher } from "@/lib/theme";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const cairo = Cairo({
  variable: "--font-arabic",
  subsets: ["arabic", "latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "DMEX Investment Portfolio",
  description: "Secure investment portfolio management for DMEX.",
};

const directionScript = `try{var l=localStorage.getItem('dmex.language');if(l==='ar'){document.documentElement.lang='ar';document.documentElement.dir='rtl';}}catch(e){}`;
// Applied before paint so a light-theme choice doesn't flash dark-then-light on load.
const themeScript = `try{var th=localStorage.getItem('dmex.theme');if(th==='light'){document.documentElement.dataset.theme='light';}}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${cairo.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: directionScript }} />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          <LanguageProvider>
            {children}
            <LanguageSwitcher />
            <ThemeSwitcher />
          </LanguageProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
