import { LoaderCircle } from 'lucide-react';
export default function PageLoading({ label = '正在加载页面' }: { label?: string }) {
  return <div className="glass-panel flex min-h-40 items-center justify-center gap-3 rounded-lg p-6 text-sm" role="status" aria-live="polite"><LoaderCircle className="h-5 w-5 animate-spin" />{label}</div>;
}
