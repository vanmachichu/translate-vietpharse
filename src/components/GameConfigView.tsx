import { useState } from 'react';
import { Check, Copy, Terminal } from 'lucide-react';

interface GameConfigViewProps {
  baseUrl: string;
}

interface CopyBlockProps {
  id: string;
  title: string;
  description: string;
  code: string;
  copiedId: string | null;
  onCopy: (id: string, text: string) => void;
}

function CopyBlock({ id, title, description, code, copiedId, onCopy }: CopyBlockProps) {
  const isCopied = copiedId === id;
  return (
    <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{description}</p>
        </div>
        <button
          type="button"
          onClick={() => onCopy(id, code)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
        >
          {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {isCopied ? 'Đã sao chép' : 'Sao chép cấu hình'}
        </button>
      </div>
      <pre className="p-5 bg-slate-50 dark:bg-slate-950 font-mono text-xs text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
        {code}
      </pre>
    </div>
  );
}

export function GameConfigView({ baseUrl }: GameConfigViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const runLiveProbe = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const sample = encodeURIComponent('恭喜你！获得了{0}经验值。');
      const res = await fetch(`/translate?from=zh-CN&to=vi&text=${sample}`);
      const txt = await res.text();
      setTestResult(`HTTP ${res.status} (${res.headers.get('content-type')}) -> "${txt}"`);
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : 'Kiểm tra thất bại');
    } finally {
      setTesting(false);
    }
  };

  const xunityIni = `[Service]
Endpoint=CustomTranslate
FallbackEndpoint=

[General]
Language=vi
FromLanguage=zh-CN

[Custom]
Url=${baseUrl}/translate
EnableShortDelay=False
DisableSpamChecks=True

[Behaviour]
MaxCharactersPerTranslation=500
IgnoreWhitespaceInDialogue=True
EnableBatching=False`;

  const xunityCustomParamsIni = `; Nếu plugin yêu cầu truyền tham số mode hoặc định dạng rõ ràng:
[Service]
Endpoint=CustomTranslate

[Custom]
Url=${baseUrl}/api/translate?mode=vp&policy=first&format=text`;

  const curlTest = `curl -G "${baseUrl}/translate" --data-urlencode "from=zh-CN" --data-urlencode "to=vi" --data-urlencode "text=林动获得了100经验值！"`;

  const jsSnippet = `// RPG Maker MV/MZ hoặc WebGL gọi qua HTTP GET
const text = "你好，冒险者！";
const url = \`${baseUrl}/api/translate?format=json&text=\${encodeURIComponent(text)}\`;
const res = await fetch(url);
const data = await res.json();
console.log(data.translated); // "Xin chào, Nhà Mạo Hiểm!"`;

  const queryParams = [
    { name: 'text / q / source / s', required: 'Bắt buộc', desc: 'Chuỗi văn bản gốc tiếng Trung cần dịch (URL-encoded).' },
    { name: 'from / to / sl / tl', required: 'Tùy chọn', desc: 'Mã ngôn ngữ từ plugin game (ví dụ from=zh-CN&to=vi). Backend tự nhận diện và phản hồi tương thích.' },
    { name: 'mode', required: 'Tùy chọn', desc: 'vp (VietPhrase mặc định), vp_bracket ([nghĩa]), hoặc hv (Hán Việt).' },
    { name: 'policy', required: 'Tùy chọn', desc: 'first (lấy nghĩa đầu trước dấu / — khuyên dùng cho game) hoặc slash (giữ tất cả nghĩa).' },
    { name: 'format', required: 'Tùy chọn', desc: 'text (mặc định trên /translate, trả về chuỗi thuần text/plain cho XUnity CustomTranslate), json (trả về JSON chi tiết), google (cấu trúc Google GTX).' },
    { name: 'tags', required: 'Tùy chọn', desc: 'Đặt tags=0 để tắt bảo toàn thẻ màu/biến game (<color>, {0}, %s). Mặc định là bật.' },
  ];

  return (
    <div className="space-y-6">
      {/* Live Endpoint Verification Banner */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Kết nối Custom Translate bằng phương thức GET
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
            Plugin <span className="font-mono font-medium">XUnity.AutoTranslator</span> (chế độ <span className="font-mono">CustomTranslate</span>) tự động gửi request{' '}
            <span className="font-mono">GET &lt;Url&gt;?from=zh-CN&amp;to=vi&amp;text=...</span> và đọc trực tiếp chuỗi văn bản thuần (<span className="font-mono">text/plain; charset=utf-8</span>) từ body phản hồi.
          </p>
          {testResult && (
            <div className="pt-1 font-mono text-xs text-emerald-700 dark:text-emerald-400">
              {testResult}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void runLiveProbe()}
          disabled={testing}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Terminal className="w-3.5 h-3.5" />
          {testing ? 'Đang thử GET...' : 'Kiểm tra phản hồi CustomTranslate'}
        </button>
      </div>

      <CopyBlock
        id="xunity-ini"
        title="1. XUnity.AutoTranslator — Config.ini (Khuyên dùng)"
        description="Dán trực tiếp vào file AutoTranslator/Config.ini trong thư mục BepInEx hoặc ReiPatcher của game Unity."
        code={xunityIni}
        copiedId={copiedId}
        onCopy={handleCopy}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <CopyBlock
          id="xunity-params"
          title="2. Tùy chọn tham số GET mở rộng"
          description="Khi muốn ép cứng chế độ dịch hoặc chính sách nhiều nghĩa ngay trên URL."
          code={xunityCustomParamsIni}
          copiedId={copiedId}
          onCopy={handleCopy}
        />

        <CopyBlock
          id="curl-test"
          title="3. Kiểm tra nhanh bằng cURL (Terminal)"
          description="Thử nghiệm trực tiếp từ Command Prompt / Terminal để xác nhận máy game gọi được backend."
          code={curlTest}
          copiedId={copiedId}
          onCopy={handleCopy}
        />
      </div>

      <CopyBlock
        id="js-snippet"
        title="4. Tích hợp RPG Maker MV/MZ, Ren'Py hoặc WebGL"
        description="Hỗ trợ CORS đầy đủ (*), gọi trực tiếp bằng GET hoặc POST từ engine game HTML5/JS."
        code={jsSnippet}
        copiedId={copiedId}
        onCopy={handleCopy}
      />

      {/* Query Parameters Reference Table */}
      <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Bảng tham số hỗ trợ trên phương thức GET
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-5">Tham số Query</th>
                <th className="py-2.5 px-5">Mức độ</th>
                <th className="py-2.5 px-5">Mô tả chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {queryParams.map((p) => (
                <tr key={p.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-2.5 px-5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {p.name}
                  </td>
                  <td className="py-2.5 px-5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {p.required}
                  </td>
                  <td className="py-2.5 px-5 text-slate-600 dark:text-slate-300 leading-relaxed">
                    {p.desc}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
