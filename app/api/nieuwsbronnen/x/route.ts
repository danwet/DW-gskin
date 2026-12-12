import { sessionUser, unauthorized } from "@/lib/api-auth";
import { leesMailGeheugen } from "@/lib/agent/mail-geheugen";
import { z } from "zod/v4";

const resultaat = z.object({
  data:z.array(z.object({id:z.string(),text:z.string(),author_id:z.string(),created_at:z.string(),note_tweet:z.object({text:z.string()}).optional()})).optional(),
  includes:z.object({users:z.array(z.object({id:z.string(),username:z.string()}))}).optional(),
  meta:z.object({result_count:z.number()}),
});

export async function POST(request:Request) {
  const user=await sessionUser();
  if (!user) return unauthorized();
  if (request.headers.get("x-gskin-actie")!=="x-ophalen") return new Response(null,{status:403});
  const token=process.env.X_BEARER_TOKEN;
  if (!token || process.env.X_ACCOUNT_EMAIL?.toLowerCase()!==user.email) {
    return Response.json({error:"X is voor dit account nog niet gekoppeld."},{status:409});
  }
  try {
    const accounts=(await leesMailGeheugen(user.id)).media?.xAccounts;
    if (!accounts?.length) return Response.json({error:"Kies eerst X-accounts in Voorkeuren."},{status:400});
    const query="("+accounts.map(naam=>"from:"+naam).join(" OR ")+") -is:retweet -is:reply";
    const params=new URLSearchParams({query,max_results:"20",expansions:"author_id","tweet.fields":"created_at,author_id,note_tweet","user.fields":"username"});
    const res=await fetch("https://api.x.com/2/tweets/search/recent?"+params,{
      headers:{Authorization:"Bearer "+token},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000),
    });
    if(!res.ok) throw Error();
    const posts=resultaat.parse(await res.json());
    const artikelen=(posts.data??[]).flatMap(post=>{
      const naam=posts.includes?.users.find(u=>u.id===post.author_id)?.username;
      if(!naam || !accounts.some(a=>a.toLowerCase()===naam.toLowerCase())) return [];
      const tekst=post.note_tweet?.text || post.text;
      return [{titel:tekst.length>110?tekst.slice(0,107)+"…":tekst,tekst,bron:"X · @"+naam,datum:Date.parse(post.created_at),
        link:"https://x.com/"+naam+"/status/"+post.id,x:true}];
    });
    return Response.json(artikelen,{headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({error:"X-berichten konden niet worden opgehaald. Controleer het token en het API-tegoed."},{status:502});
  }
}
