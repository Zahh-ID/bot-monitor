-- Small JSON codec. No eval, external modules, OS calls, or shell transport.
local json={null={}}
local function quote(s)
 return '"'..s:gsub('[%z\1-\31\\"]',function(c)
  local m={['"']='\\"',['\\']='\\\\',['\b']='\\b',['\f']='\\f',['\n']='\\n',['\r']='\\r',['\t']='\\t'}
  return m[c]or string.format('\\u%04x',c:byte())
 end)..'"'
end
function json.encode(v,depth)
 depth=(depth or 0)+1;assert(depth<64,'JSON too deep')
 if v==json.null or v==nil then return 'null'end
 local t=type(v)
 if t=='string'then return quote(v)end
 if t=='boolean'then return tostring(v)end
 if t=='number'then assert(v==v and v~=math.huge and v~=-math.huge,'Invalid number');return tostring(v)end
 assert(t=='table','Unsupported JSON value')
 local n,count,array=0,0,true
 for k in pairs(v)do count=count+1;if type(k)~='number'or k<1 or k%1~=0 then array=false else n=math.max(n,k)end end
 local out={}
 if array and n==count and count>0 then for i=1,n do out[i]=json.encode(v[i],depth)end;return '['..table.concat(out,',')..']'end
 for k,item in pairs(v)do out[#out+1]=quote(tostring(k))..':'..json.encode(item,depth)end
 return '{'..table.concat(out,',')..'}'
end
function json.decode(s)
 assert(type(s)=='string'and #s<=1048576,'Invalid JSON body')
 local i,n=1,#s
 local function ws()while i<=n and s:sub(i,i):match('%s')do i=i+1 end end
 local function utf(c)
  if c<128 then return string.char(c)elseif c<2048 then return string.char(192+math.floor(c/64),128+c%64)
  elseif c<65536 then return string.char(224+math.floor(c/4096),128+math.floor(c/64)%64,128+c%64)
  else return string.char(240+math.floor(c/262144),128+math.floor(c/4096)%64,128+math.floor(c/64)%64,128+c%64)end
 end
 local function str()
  assert(s:sub(i,i)=='"','Expected JSON string');i=i+1;local out={}
  while i<=n do local c=s:sub(i,i);i=i+1
   if c=='"'then return table.concat(out)end
   if c=='\\'then c=s:sub(i,i);i=i+1;local escapes={['"']='"',['\\']='\\',['/']='/',b='\b',f='\f',n='\n',r='\r',t='\t'}
    if c=='u'then local code=tonumber(s:sub(i,i+3),16);assert(code,'Invalid Unicode');i=i+4
     if code>=55296 and code<=56319 then assert(s:sub(i,i+1)=='\\u','Missing surrogate');local low=tonumber(s:sub(i+2,i+5),16);assert(low and low>=56320 and low<=57343,'Invalid surrogate');i=i+6;code=65536+(code-55296)*1024+low-56320 end
     out[#out+1]=utf(code)
    else assert(escapes[c],'Invalid JSON escape');out[#out+1]=escapes[c]end
   else assert(c:byte()>=32,'Invalid control character');out[#out+1]=c end
  end;error('Unterminated JSON string')
 end
 local value
 value=function(depth)
  assert(depth<64,'JSON too deep');ws();local c=s:sub(i,i)
  if c=='"'then return str()end
  if c=='{'or c=='['then local obj=c=='{';local finish=obj and '}'or']';i=i+1;ws();local out={}
   if s:sub(i,i)==finish then i=i+1;return out end
   while true do ws();local k;if obj then k=str();ws();assert(s:sub(i,i)==':','Missing colon');i=i+1 else k=#out+1 end
    out[k]=value(depth+1);ws();c=s:sub(i,i);i=i+1;if c==finish then return out end;assert(c==',','Missing comma')
   end
  end
  for word,v in pairs({['true']=true,['false']=false,['null']=json.null})do if s:sub(i,i+#word-1)==word then i=i+#word;return v end end
  local token=s:sub(i):match('^-?%d+%.?%d*[eE]?[+-]?%d*');assert(token and #token>0,'Invalid JSON token');local num=tonumber(token);assert(num,'Invalid JSON number');i=i+#token;return num
 end
 local result=value(0);ws();assert(i>n,'Trailing JSON data');return result
end
return json
