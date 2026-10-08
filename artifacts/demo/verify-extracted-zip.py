import zipfile,pathlib,subprocess,json,time,urllib.request,os,signal,hashlib
root=pathlib.Path(__file__).resolve().parents[2]; target=pathlib.Path('/tmp/pmo-guided-zip-'+str(int(time.time()))); target.mkdir(); report={'started_at':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'extracted_to':str(target),'checks':[]}; server=None
archive=root/'delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip'
report['archive_sha256']=hashlib.sha256(archive.read_bytes()).hexdigest()
with zipfile.ZipFile(archive) as z:z.extractall(target)
work=target/'pmo_project_procore'
version=json.loads((root/'artifacts/demo/final/final-code-version.json').read_text())
for item in version['files']:
 assert hashlib.sha256((work/item['path']).read_bytes()).hexdigest()==item['sha256'],item['path']
report['source_sha256']=version['source_sha256'];report['source_files_verified']=len(version['files'])
env=dict(os.environ,PMO_DEMO_NAME='pmo_guided_zip_final_'+str(int(time.time())),PMO_DEMO_PORT='3457',PMO_DEMO_MODEL_OFF='1'); log=open('/tmp/pmo-guided-zip-install.log','w')
def run(name,args):
 t=time.monotonic(); r=subprocess.run(args,cwd=work,env=env,stdout=log,stderr=subprocess.STDOUT);report['checks'].append({'name':name,'status':'PASS' if r.returncode==0 else 'FAIL','seconds':round(time.monotonic()-t,3)});assert r.returncode==0,name
try:
 run('npm ci',['npm','ci']);run('demo setup',['npm','run','demo:setup']);server=subprocess.Popen(['npm','run','demo:start'],cwd=work,env=env,stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
 for i in range(300):
  try:
   if urllib.request.urlopen('http://127.0.0.1:3457/api/ready',timeout=1).status==200:break
  except Exception:time.sleep(.1)
 else:raise Exception('not ready')
 report['checks'].append({'name':'demo start /api/ready','status':'PASS'});env.update(DEMO_GUIDED_EXTERNAL='1',BASE_URL='http://127.0.0.1:3457');run('eight browser steps from extracted source',['node','tests/e2e/demo-guided.mjs']);report['status']='PASS'
except Exception as e:report.update(status='FAIL',error=str(e))
finally:
 if server:
  os.killpg(server.pid,signal.SIGTERM);server.wait(timeout=30)
 log.close();(root/'artifacts/demo/zip-install.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))

if report.get("status")!="PASS":raise SystemExit(1)
