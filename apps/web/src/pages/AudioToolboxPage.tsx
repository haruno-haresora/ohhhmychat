import { useRef, useState, type ChangeEvent } from "react";
import {
  Activity,
  AudioLines,
  CheckCircle2,
  Download,
  FileAudio,
  Gauge,
  Scissors,
  SlidersHorizontal,
  Split,
  Upload,
  Waves,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import type { Attachment, AudioProbeInfo, AudioToolOutput } from "../types";
import { Button, Spinner } from "../components/ui";

const codecOptions = {
  mp3: ["copy", "mp3"],
  m4a: ["copy", "aac", "alac"],
  wav: ["copy", "pcm_s16le"],
  flac: ["copy", "flac"],
  ogg: ["copy", "vorbis", "opus", "flac"],
  opus: ["copy", "opus"],
  mka: ["copy", "mp3", "aac", "flac", "alac", "opus", "vorbis", "pcm_s16le"],
} as const;

type Container = keyof typeof codecOptions;
type Codec = (typeof codecOptions)[Container][number];

function formatBytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 ** 2) return `${(size / 1024).toFixed(1)} KiB`;
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MiB`;
  return `${(size / 1024 ** 3).toFixed(2)} GiB`;
}

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds)) return "—";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = (seconds % 60).toFixed(3).padStart(6, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

function optionalNumber(value: string) {
  if (!value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function AudioToolboxPage() {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Attachment>();
  const [probe, setProbe] = useState<AudioProbeInfo>();
  const [outputs, setOutputs] = useState<AudioToolOutput[]>([]);
  const [uploading, setUploading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [container, setContainer] = useState<Container>("mp3");
  const [codec, setCodec] = useState<Codec>("mp3");
  const [bitRate, setBitRate] = useState("320");
  const [sampleRate, setSampleRate] = useState("");
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [channelMode, setChannelMode] = useState<"keep" | "mono" | "stereo" | "extract">("keep");
  const [selectedChannels, setSelectedChannels] = useState<number[]>([]);

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    setError("");
    setOutputs([]);
    try {
      const attachment = await api.files.upload(file);
      const detail = await api.audio.probe(attachment.id);
      setSource(attachment);
      setProbe(detail);
      setSelectedChannels([]);
      const sourceCodec = detail.streams[0]?.codec;
      const sourceExtension = file.name.split(".").pop()?.toLowerCase() as Container | undefined;
      if (sourceExtension && sourceExtension in codecOptions) {
        setContainer(sourceExtension);
        const available = codecOptions[sourceExtension] as readonly string[];
        setCodec((available.includes(sourceCodec ?? "") ? sourceCodec : "copy") as Codec);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("audioTool.probeFailed"));
    } finally {
      setUploading(false);
    }
  };

  const convert = async () => {
    if (!source || !probe) return;
    setProcessing(true);
    setError("");
    try {
      const result = await api.audio.convert({
        attachmentHash: source.id,
        container,
        codec,
        bitRateKbps: optionalNumber(bitRate),
        sampleRate: optionalNumber(sampleRate),
        startSeconds: optionalNumber(rangeStart),
        endSeconds: optionalNumber(rangeEnd),
        channelMode,
        selectedChannels: channelMode === "extract" ? selectedChannels : undefined,
      });
      setOutputs(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("audioTool.convertFailed"));
    } finally {
      setProcessing(false);
    }
  };

  const updateContainer = (next: Container) => {
    setContainer(next);
    const available = codecOptions[next] as readonly string[];
    if (!available.includes(codec)) setCodec(available[1] as Codec ?? "copy");
  };

  const stream = probe?.streams[0];

  return (
    <div className="page-scroll h-full overflow-y-auto bg-canvas">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-9">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[.16em] text-accent">FFmpeg</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-[-.035em]">{t("audioTool.title")}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">{t("audioTool.description")}</p>
          </div>
          <input ref={inputRef} type="file" className="hidden" accept="audio/*,.mp3,.m4a,.wav,.wave,.alac,.flac,.ogg,.oga,.opus,.aac,.mka" onChange={(event) => void upload(event)} />
          <Button onClick={() => inputRef.current?.click()} disabled={uploading || processing}>
            {uploading ? <Spinner /> : <Upload size={16} />}{t("audioTool.upload")}
          </Button>
        </header>

        {error && <button type="button" className="mt-5 w-full rounded-2xl bg-danger/10 px-4 py-3 text-left text-sm text-danger" onClick={() => setError("")}>{error}</button>}

        {!source || !probe ? (
          <button type="button" className="audio-drop mt-8 grid min-h-72 w-full place-items-center rounded-3xl border border-dashed border-line bg-surface text-center shadow-panel" onClick={() => inputRef.current?.click()}>
            <span>
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-accent-soft text-accent"><FileAudio size={30} /></span>
              <strong className="mt-5 block text-lg">{uploading ? t("audioTool.inspecting") : t("audioTool.dropTitle")}</strong>
              <span className="mt-2 block text-sm text-muted">{t("audioTool.dropHint")}</span>
            </span>
          </button>
        ) : (
          <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,.9fr)_minmax(24rem,1.1fr)]">
            <div className="grid content-start gap-5">
              <section className="animate-panel-in rounded-3xl border border-line bg-surface p-5 shadow-panel">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-accent-soft text-accent"><Waves size={20} /></span>
                  <div className="min-w-0 flex-1"><h2 className="truncate font-semibold">{source.name}</h2><p className="text-xs text-muted">{probe.formatLongName}</p></div>
                  <span className="rounded-full bg-success/10 px-2.5 py-1 text-[11px] font-semibold text-success">{t("audioTool.ready")}</span>
                </div>
                <audio className="mt-4 w-full" src={source.url} controls preload="metadata" />
                <AudioDetails probe={probe} />
              </section>

              {!!Object.keys(probe.tags).length && (
                <section className="rounded-3xl border border-line bg-surface p-5 shadow-panel">
                  <h2 className="font-semibold">{t("audioTool.metadata")}</h2>
                  <dl className="mt-4 grid gap-2 text-xs">
                    {Object.entries(probe.tags).map(([key, value]) => <div key={key} className="grid grid-cols-[8rem_minmax(0,1fr)] gap-3 rounded-xl bg-canvas px-3 py-2"><dt className="truncate font-mono text-muted">{key}</dt><dd className="break-all">{value}</dd></div>)}
                  </dl>
                </section>
              )}
            </div>

            <section className="animate-panel-in rounded-3xl border border-line bg-surface p-5 shadow-panel sm:p-6">
              <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><SlidersHorizontal size={18} /></span><div><h2 className="font-semibold">{t("audioTool.transform")}</h2><p className="text-xs text-muted">{t("audioTool.copyHint")}</p></div></div>
              <div className="mt-6 grid gap-4 sm:grid-cols-2">
                <SelectField label={t("audioTool.container")} value={container} onChange={(value) => updateContainer(value as Container)} options={Object.keys(codecOptions).map((value) => ({ value, label: value.toUpperCase() }))} />
                <SelectField label={t("audioTool.codec")} value={codec} onChange={(value) => setCodec(value as Codec)} options={codecOptions[container].map((value) => ({ value, label: value === "copy" ? t("audioTool.copyCodec") : value }))} />
                <NumberField label={t("audioTool.bitRate")} value={bitRate} onChange={setBitRate} placeholder="320" suffix="kbps" />
                <SelectField label={t("audioTool.sampleRate")} value={sampleRate} onChange={setSampleRate} options={[
                  { value: "", label: t("audioTool.keepOriginal") },
                  ...[8000, 16000, 22050, 32000, 44100, 48000, 88200, 96000, 176400, 192000].map((value) => ({ value: String(value), label: `${value} Hz` })),
                ]} />
              </div>

              <div className="mt-5 rounded-2xl bg-canvas p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><Scissors size={15} className="text-accent" />{t("audioTool.lengthRange")}</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2"><NumberField label={t("audioTool.start")} value={rangeStart} onChange={setRangeStart} placeholder="0" suffix="s" /><NumberField label={t("audioTool.end")} value={rangeEnd} onChange={setRangeEnd} placeholder={probe.duration.toFixed(3)} suffix="s" /></div>
              </div>

              <div className="mt-5 rounded-2xl bg-canvas p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold"><Split size={15} className="text-accent" />{t("audioTool.channelProcessing")}</h3>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(["keep", "mono", "stereo", "extract"] as const).map((mode) => (
                    <button key={mode} type="button" className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${channelMode === mode ? "border-accent bg-accent-soft text-accent" : "border-line bg-surface text-muted hover:text-ink"}`} onClick={() => setChannelMode(mode)}>{t(`audioTool.channel.${mode}`)}</button>
                  ))}
                </div>
                {channelMode === "extract" && stream && (
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {Array.from({ length: stream.channels }, (_, channel) => (
                      <label key={channel} className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs"><input type="checkbox" className="accent-accent" checked={selectedChannels.includes(channel)} onChange={(event) => setSelectedChannels((items) => event.target.checked ? [...items, channel].sort((a, b) => a - b) : items.filter((item) => item !== channel))} />{t("audioTool.channelNumber", { count: channel + 1 })}</label>
                    ))}
                  </div>
                )}
                {stream && stream.channels > 2 && <p className="mt-3 text-xs leading-5 text-muted">{t("audioTool.downmixHint", { layout: stream.channelLayout })}</p>}
              </div>

              <Button className="mt-6 w-full" disabled={processing || (channelMode === "extract" && !selectedChannels.length)} onClick={() => void convert()}>
                {processing ? <Spinner /> : <AudioLines size={17} />}{processing ? t("audioTool.processing") : t("audioTool.convert")}
              </Button>
              <p className="mt-3 text-center text-[11px] leading-5 text-muted">{t("audioTool.metadataHint")}</p>
            </section>
          </div>
        )}

        {!!outputs.length && (
          <section className="mt-7">
            <div className="flex items-center gap-3"><CheckCircle2 className="text-success" size={20} /><h2 className="text-xl font-semibold">{t("audioTool.outputs", { count: outputs.length })}</h2></div>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              {outputs.map((output) => (
                <article key={`${output.attachment.id}-${output.attachment.name}`} className="animate-panel-in rounded-3xl border border-line bg-surface p-5 shadow-panel">
                  <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-success/10 text-success"><FileAudio size={18} /></span><div className="min-w-0 flex-1"><h3 className="truncate text-sm font-semibold">{output.attachment.name}</h3><p className="text-xs text-muted">{formatBytes(output.attachment.size)}</p></div><span className="rounded-full bg-accent-soft px-2 py-1 text-[10px] font-semibold text-accent">{output.reusedSource ? t("audioTool.reused") : output.copiedCodec ? t("audioTool.streamCopied") : t("audioTool.encoded")}</span></div>
                  <audio className="mt-4 w-full" src={output.attachment.url} controls preload="metadata" />
                  <AudioDetails probe={output.probe} compact />
                  <a className="mt-4 inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-4 text-xs font-semibold text-white transition hover:-translate-y-0.5" href={output.attachment.url} download={output.attachment.name}><Download size={14} />{t("audioTool.download")}</a>
                </article>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function AudioDetails({ probe, compact = false }: { probe: AudioProbeInfo; compact?: boolean }) {
  const { t } = useTranslation();
  const stream = probe.streams[0];
  const values = [
    { icon: Activity, label: t("audioTool.duration"), value: formatDuration(probe.duration) },
    { icon: Gauge, label: t("audioTool.bitRateLabel"), value: probe.bitRate ? `${Math.round(probe.bitRate / 1000)} kbps` : "—" },
    { icon: Waves, label: t("audioTool.sampleRateLabel"), value: stream?.sampleRate ? `${stream.sampleRate} Hz` : "—" },
    { icon: AudioLines, label: t("audioTool.channels"), value: stream ? `${stream.channels} · ${stream.channelLayout}` : "—" },
    { icon: FileAudio, label: t("audioTool.codecLabel"), value: stream?.codec ?? "—" },
    { icon: SlidersHorizontal, label: t("audioTool.sampleFormat"), value: stream?.sampleFormat ?? "—" },
    { icon: FileAudio, label: t("audioTool.format"), value: probe.format },
    { icon: Gauge, label: t("audioTool.fileSize"), value: formatBytes(probe.size) },
  ];
  return <dl className={`mt-4 grid gap-2 ${compact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2 sm:grid-cols-3"}`}>{values.map(({ icon: Icon, label, value }) => <div key={label} className="rounded-xl bg-canvas p-3"><dt className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted"><Icon size={11} />{label}</dt><dd className="mt-1 truncate text-xs font-semibold" title={String(value)}>{value}</dd></div>)}</dl>;
}

function SelectField({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: Array<{ value: string; label: string }> | readonly { value: string; label: string }[] }) {
  return <label className="grid gap-2 text-xs font-medium text-muted">{label}<select className="h-11 rounded-xl border border-line bg-raised px-3 text-sm text-ink outline-none focus:border-accent/50" value={value} onChange={(event) => onChange(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}

function NumberField({ label, value, onChange, placeholder, suffix }: { label: string; value: string; onChange: (value: string) => void; placeholder: string; suffix: string }) {
  return <label className="grid gap-2 text-xs font-medium text-muted">{label}<span className="relative"><input type="number" min="0" step="any" className="h-11 w-full rounded-xl border border-line bg-raised px-3 pr-12 text-sm text-ink outline-none focus:border-accent/50" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-muted">{suffix}</span></span></label>;
}
