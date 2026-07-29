import type { Metadata } from "next";
import { ThemeProvider } from "@/components/luxury/theme-provider";
import { PrivacyMonitoring } from "@/components/monitoring/privacy-monitoring";
import "./globals.css";

const themeScript = `(function(){try{var k="montaire.theme";var t=localStorage.getItem(k);var a=["montaire-ivory","obsidian-reserve","sapphire-atelier","bali-veranda"];if(a.indexOf(t)===-1)t="montaire-ivory";document.documentElement.setAttribute("data-theme",t);document.documentElement.style.colorScheme=t==="obsidian-reserve"?"dark":"light"}catch(e){}})()`;

export const metadata: Metadata = {
  title: "Montaire — Private Wealth Intelligence",
  description: "A private, composed view of your financial life.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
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
        <PrivacyMonitoring />
      </body>
    </html>
  );
}
