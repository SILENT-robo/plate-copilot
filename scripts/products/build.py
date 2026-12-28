import duckdb,sqlite3,re,gzip,shutil,os,unicodedata
c=duckdb.connect();rows=c.execute("select * from read_parquet('products.parquet') order by india desc,scans desc").fetchall();cols=[d[0] for d in c.description];print(len(rows))
A={'en:milk':'milk','en:eggs':'egg','en:peanuts':'peanut','en:nuts':'tree_nuts','en:gluten':'wheat','en:wheat':'wheat','en:soybeans':'soya','en:fish':'fish','en:crustaceans':'shellfish','en:molluscs':'shellfish','en:sesame-seeds':'sesame','en:mustard':'mustard'}
def ns(s): return re.sub(r'\s+',' ',''.join(ch for ch in unicodedata.normalize('NFKC',s or '') if ch.isprintable())).strip()
def key(s): return re.sub(r'[^a-z0-9]+',' ',unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode()).strip()
def grams(s):
    m=re.findall(r'(\d+(?:[.,]\d+)?)\s*(kg|g|gm|gms|grams?|ml|l|litres?|liters?)\b',(s or '').lower());
    if not m: return None
    v=float(m[-1][0].replace(',','.'));u=m[-1][1];v*=1000 if u in('kg',) or u[0]=='l' else 1
    return round(v,1) if 0.5<=v<=5000 else None
def piece(s):
    m=re.match(r'\s*(\d+)\s*(biscuits?|cookies?|pieces?|pcs?|slices?|bars?|squares?|candies|wafers?|cook\.es)\b',(s or '').lower());g=grams(s)
    return round(g/int(m[1]),2) if m and g and int(m[1])>0 else None
out={};bad=0
for r in rows:
    d=dict(zip(cols,r));n=ns(d['name'])[:90];b=ns((d['brands'] or '').split(',')[0])[:40];k,p,ca,f=(d[x] for x in('kcal','protein','carbs','fat'))
    if len(key(n))<2 or re.search(r'\b(test|unknown|xxx)\b',n.lower()): bad+=1;continue
    if min(k,p,ca,f)<0 or k>902 or p+ca+f>104 or max(p,ca,f)>100: bad+=1;continue
    e=4*p+4*ca+9*f
    if abs(k-e)>max(30,.25*max(k,e)): bad+=1;continue
    kk=(key(n),key(b),round(k/10)); q=grams(d['quantity'])
    al='|'.join(sorted({A[a] for a in (d['allergens_tags'] or []) if a in A}))
    if kk in out: o=out[kk];o[10]+=d['scans'];o[3]=o[3] or q;o[4]=o[4] or piece(d['serving_size']);o[11].append(d['code']);continue
    cat=next((x[3:].replace('-',' ') for x in reversed(d['categories_tags'] or []) if x.startswith('en:')),'')[:40]
    out[kk]=[n,b,int(d['india']),q,piece(d['serving_size']),round(k,1),round(p,1),round(ca,1),round(f,1),al,d['scans'],[d['code']],cat]
L=[v for v in out.values() if v[2] or v[10]>=4];L.sort(key=lambda v:(-v[2],-v[10]));print('dropped',bad,'kept',len(L),'indian',sum(v[2] for v in L),'with piece',sum(1 for v in L if v[4]))
if os.path.exists('p.sqlite'):os.remove('p.sqlite')
q=sqlite3.connect('p.sqlite');q.executescript("create table products(id integer primary key,name text,brand text,india int,pack_g real,piece_g real,kcal real,protein real,carbs real,fat real,allergens text,scans int,category text);create table barcodes(code text primary key,id int) without rowid;create virtual table search using fts5(name,brand,category,content='products',content_rowid='id',tokenize='unicode61 remove_diacritics 2',prefix='2 3',detail='column');")
for i,v in enumerate(L,1):
    q.execute("insert into products values(?,?,?,?,?,?,?,?,?,?,?,?,?)",(i,v[0],v[1],v[2],v[3],v[4],*v[5:9],v[9],v[10],v[12]))
    q.executemany("insert or ignore into barcodes values(?,?)",[(x,i) for x in v[11]])
q.execute("insert into search(search) values('rebuild')");q.commit();q.execute("insert into search(search) values('optimize')");q.commit();q.execute('vacuum')
for t in ['parle g','good day','maggi','kurkure','oreo','amul','bourbon','haldiram bhujia','lays','marie','dairy milk','thums up','frooti','hide seek','monaco']:
    m=' '.join(w+'*' for w in t.split());print(t,'=>',q.execute("select count(*) from search where search match ?",(m,)).fetchone()[0],q.execute("select p.name,p.brand,p.kcal,p.pack_g,p.piece_g from search s join products p on p.id=s.rowid where search match ? order by p.india desc,p.scans desc limit 3",(m,)).fetchall())
q.close()
with open('p.sqlite','rb') as a,gzip.open('products.sqlite.gz','wb',9) as z: shutil.copyfileobj(a,z)
print(os.path.getsize('p.sqlite')/1e6,os.path.getsize('products.sqlite.gz')/1e6)
