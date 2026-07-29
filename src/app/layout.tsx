import type { Metadata, Viewport } from "next";
import { ThemeProvider } from "@/components/luxury/theme-provider";
import { PrivacyMonitoring } from "@/components/monitoring/privacy-monitoring";
import { PWARegistration } from "@/components/pwa/pwa-registration";
import "./globals.css";

const themeScript = `(function(){try{var k="montaire.theme";var t=localStorage.getItem(k);var a=["montaire-ivory","obsidian-reserve","sapphire-atelier","bali-veranda"];if(a.indexOf(t)===-1)t="montaire-ivory";document.documentElement.setAttribute("data-theme",t);document.documentElement.style.colorScheme=t==="obsidian-reserve"?"dark":"light"}catch(e){}})()`;

export const metadata: Metadata = {
  title: "Montaire — Private Wealth Intelligence",
  description: "A private, composed view of your financial life.",
  applicationName: "Montaire",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/pwa-256.png", sizes: "256x256", type: "image/png" },
    ],
    apple: [{ url: "/pwa-256.png", sizes: "256x256", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: "Montaire",
    statusBarStyle: "black-translucent",
  },
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f3f0ea" },
    { media: "(prefers-color-scheme: dark)", color: "#0d1117" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme="montaire-ivory"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
        <PWARegistration />
        <PrivacyMonitoring />
      </body>
    </html>
  );
}
