"""Start the local workbench using the AppKey stored in the supplied Word file."""
import os
from pathlib import Path
import struct
import subprocess
import sys
import re
import shutil

root = Path(__file__).resolve().parent.parent
env = os.environ.copy()
dotenv = root / '.env'
if dotenv.is_file():
    for raw in dotenv.read_text(encoding='utf-8-sig').splitlines():
        line = raw.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        name, value = line.split('=', 1)
        name = name.strip()
        if name:
            env.setdefault(name, value.strip().strip('"').strip("'"))
if not env.get('WFDATA_APP_KEY'):
    sys.path.insert(0, str(root / '.workbench-deps'))
    try:
        import olefile
        path = root / 'apikey' / '万方apikey.doc'
        with olefile.OleFileIO(str(path)) as document:
            data = document.openstream('WordDocument').read()
        start, end = struct.unpack_from('<II', data, 24)
        key = data[start:end].decode('utf-16le').strip('\x00\r\n\t ')
        if not key or any(c.isspace() for c in key):
            raise ValueError('AppKey 内容无效')
        env['WFDATA_APP_KEY'] = key
    except (ImportError, OSError, ValueError, struct.error) as exc:
        raise SystemExit('无法读取万方 AppKey；请配置 WFDATA_APP_KEY 或检查本机密钥文件。') from exc
env['HOST'] = '127.0.0.1'
env.setdefault('AI_QUOTA_ENABLED', '0')
env.pop('DASHSCOPE_API_KEY', None)
if not env.get('QIANWEN_API_KEY'):
    try:
        found = re.search(r'\bsk-(?!sp-)[A-Za-z0-9._-]{16,}', (root / 'apikey' / '千问.txt').read_text(encoding='utf-8-sig'))
        if found:
            env['QIANWEN_API_KEY'] = found.group()
    except (OSError, UnicodeError):
        pass
if not env.get('DEEPSEEK_API_KEY'):
    try:
        found = re.search(r'sk-[A-Za-z0-9_.-]+', (root / 'apikey' / 'deepseekapi密钥.txt').read_text(encoding='utf-8-sig'))
        if found:
            env['DEEPSEEK_API_KEY'] = found.group()
    except (OSError, UnicodeError):
        pass
if not env.get('LONGCAT_API_KEY'):
    try:
        key = (root / 'apikey' / 'long-cat.txt').read_text(encoding='utf-8-sig').strip()
        if re.fullmatch(r'[!-~]{20,256}', key):
            env['LONGCAT_API_KEY'] = key
    except (OSError, UnicodeError):
        pass
print(f"正在启动工作台，请在浏览器打开 http://127.0.0.1:{env.get('PORT', '8766')}/ 。关闭此窗口将停止服务。", flush=True)
node = os.environ.get('ZHIXU_NODE') or shutil.which('node') or next((str(p) for p in sorted((Path(os.environ.get('ProgramFiles', sys.prefix)) / 'WindowsApps').glob('OpenAI.CodexPrimaryRuntime*/dependencies/node/bin/node.exe'), reverse=True)), '')
if not node: raise SystemExit('未找到 Node.js 运行环境。')
raise SystemExit(subprocess.call([node, 'server.cjs'], cwd=str(root / 'research-onboarding'), env=env))
