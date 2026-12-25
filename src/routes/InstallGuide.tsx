import { Share, SquarePlus, CheckCircle2, MoreVertical, Download } from "lucide-react";
import { Button, Card, PageHeader } from "@/components/ui";
import { MicTest } from "@/components/MicTest";
import { useInstall } from "@/lib/hooks";

const IOS_STEPS = [
  { icon: Share, title: "Touchez « Partager »", text: "Le carré avec une flèche, en bas de Safari." },
  { icon: SquarePlus, title: "« Sur l'écran d'accueil »", text: "Faites défiler la liste si besoin." },
  { icon: CheckCircle2, title: "Touchez « Ajouter »", text: "L'icône JASAM-ROUTE apparaît avec vos apps." },
];

const ANDROID_STEPS = [
  { icon: MoreVertical, title: "Ouvrez le menu ⋮", text: "En haut à droite de Chrome." },
  { icon: Download, title: "« Installer l'application »", text: "Ou « Ajouter à l'écran d'accueil »." },
  { icon: CheckCircle2, title: "Confirmez", text: "L'app s'ouvre comme une vraie application." },
];

export default function InstallGuide() {
  const install = useInstall();
  const steps = install.ios ? IOS_STEPS : ANDROID_STEPS;

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Installer l'app" subtitle={install.ios ? "Sur iPhone, avec Safari (iOS 16.4 ou plus)." : "Sur Android, avec Chrome."} />
      {install.installed ? (
        <Card className="p-6 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-brand-600" />
          <p className="mt-3 font-bold text-ink-900">L'application est déjà installée.</p>
        </Card>
      ) : (
        <>
          {install.canPrompt && (
            <Button size="lg" variant="brand" block className="mb-5" onClick={() => void install.prompt()}>
              Installer maintenant
            </Button>
          )}
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={s.title}>
                <Card className="flex animate-fade-up items-center gap-4 p-5" style={{ animationDelay: `${i * 70}ms` }}>
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-ink-900 text-white">
                    <s.icon className="h-6 w-6" />
                  </span>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-500">Étape {i + 1}</p>
                    <p className="font-bold text-ink-900">{s.title}</p>
                    <p className="text-sm text-ink-500">{s.text}</p>
                  </div>
                </Card>
              </li>
            ))}
          </ol>
          <p className="mt-6 text-center text-sm text-ink-500">Une fois installée, l'app fonctionne même sans réseau pour la recherche.</p>
        </>
      )}
      <Card className="mt-6 p-5">
        <h2 className="text-lg font-bold text-ink-900">Tester le micro</h2>
        <p className="mb-4 mt-1 text-sm text-ink-500">Autorisez le micro maintenant, pas devant l'agent.</p>
        <MicTest />
      </Card>
    </div>
  );
}
