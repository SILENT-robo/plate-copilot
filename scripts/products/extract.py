import duckdb,time
U="food.parquet"
n=lambda k:f"list_filter(nutriments, lambda x: x.name='{k}')[1].\"100g\""
c=duckdb.connect('w.db');c.execute("install httpfs;load httpfs;set memory_limit='4GB';set enable_external_file_cache=false;set preserve_insertion_order=false;set enable_progress_bar=false")
s=time.time()
c.execute(f"""create table p as select * from (select code,coalesce(list_filter(product_name,lambda x:x.lang='en')[1].text,list_filter(product_name,lambda x:x.lang='main')[1].text,product_name[1].text) as name,
 brands,quantity,serving_size,serving_quantity,coalesce(list_contains(countries_tags,'en:india'),false) or code like '890%' as india,categories_tags,allergens_tags,coalesce(unique_scans_n,0) scans,
 coalesce({n('energy-kcal')},{n('energy')}/4.184) kcal,{n('proteins')} protein,{n('carbohydrates')} carbs,{n('fat')} fat from read_parquet('{U}'))
 where name<>'' and kcal is not null and protein is not null and carbs is not null and fat is not null""")
print('seconds',round(time.time()-s));print(c.execute("select count(*),count(*) filter(india),count(*) filter(scans>0),count(*) filter(scans>=3),count(*) filter(scans>=10) from p").fetchall())
c.execute("copy (select * from p where india or scans>=2) to 'products.parquet' (format parquet,compression zstd)")
print(c.execute("select name,brands,kcal,quantity,scans from p where india order by scans desc limit 15").fetchall())
