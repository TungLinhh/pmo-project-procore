#!/usr/bin/env python3
"""Build a source-only delivery and verify every ZIP entry; never include private runtime data."""
import hashlib,json,pathlib,re,subprocess,zipfile,sys
root=pathlib.Path(__file__).resolve().parents[1]
out=root/'delivery'/'PMO_HANDOVER_2026-10-09';out.mkdir(parents=True,exist_ok=True)
raw=subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z'],cwd=root).decode().split('\0')
exclude={'.demo','node_modules','.git','artifacts','uploads','pgdata','dist','reference_sheets','backups'}
files=[]
for value in sorted(set(raw)):
 if not value:continue
 p=pathlib.PurePosixPath(value)
 if p.parts[0]=='delivery' or any(part in exclude for part in p.parts) or p.name in {'.env','pmo.env'} or p.suffix in {'.log','.pem','.key','.dump','.zip'} or p.name.startswith('.env.') and p.name not in {'.env.example','.env.sample'}:continue
 path=root/value
 if not path.is_file() or path.is_symlink():continue
 data=path.read_bytes()
 if re.search(rb'(?:sk-or-v1-|sk-proj-)[A-Za-z0-9_-]{32,}',data):raise RuntimeError('Secret-like material in '+value)
 files.append((value,data))
manifest={'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root).decode().strip(),'scope':'SOURCE_ONLY_NO_RUNTIME_DATA_OR_AUDIT_ARTIFACTS','files':[{'path':p,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()} for p,b in files]}
archive=out/'PMO_PROJECT.zip'
with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
 for p,b in files:z.writestr('pmo_project_procore/'+p,b)
 z.writestr('pmo_project_procore/DELIVERY_MANIFEST.json',json.dumps(manifest,indent=2))
with zipfile.ZipFile(archive) as z:
 assert z.testzip() is None
 for row in manifest['files']:assert hashlib.sha256(z.read('pmo_project_procore/'+row['path'])).hexdigest()==row['sha256']
(out/'DEMO_GUIDE.md').write_bytes((root/'docs'/'DEMO_GUIDE.md').read_bytes())
(out/'GUIDE_VI.md').write_bytes((root/'docs'/'GUIDE_VI.md').read_bytes())
(out/'ZIP_ENTRIES.json').write_text(json.dumps(manifest,indent=2))
for name in ['1_API_EVENT_CONTRACT.md','2_ARCHITECTURE_WORKFLOW.md','3_ENVIRONMENT_SETUP.md']:(out/name).write_bytes((root/'docs'/'delivery'/name).read_bytes())
receipt={'status':'PASS','commit':manifest['commit'],'zip':str(archive),'files':len(files),'bytes':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'contents_verified':True,'private_runtime_data_included':False}
(out/'PACKAGE_VERIFICATION.json').write_text(json.dumps(receipt,indent=2))
(out/'README.md').write_text('# PMO bàn giao\n\nGiải nén PMO_PROJECT.zip và làm theo pmo_project_procore/docs/GUIDE_VI.md hoặc 3_ENVIRONMENT_SETUP.md đi kèm. Chạy npm ci, chọn DATABASE_URL tường minh, npm run setup, npm run build rồi npm start. Bootstrap tạo một tenant và một admin; dự án, zone và hợp đồng ban đầu rỗng.\n\nZIP gồm mã nguồn, migrations, test tổng hợp và tài liệu. Không có dữ liệu demo hoặc hồ sơ khách hàng. Không chứa API key, node_modules, DB, uploads hay dữ liệu/sao lưu riêng tư. DEMO_GUIDE.md chỉ là tài liệu lịch sử, không dùng để cài đặt.\n\nPACKAGE_VERIFICATION.json ghi rõ SHA-256 của ZIP và kết quả kiểm tra. Chỉ receipt có verified_at, frontend_build và suites mới xác minh npm ci, clean install, API và trình duyệt trên bản giải nén. Việc đóng gói tự nó không chứng nhận production.\n')
print(json.dumps(receipt,indent=2))
