import {ensureRideUpdates,listJourneyUpdates,saveJourneyUpdate} from '../../../lib/journey-store';
import {syncFeed} from '../../../lib/feed';
import {getDb} from "../../../db";import {families,assignments,changes,absences} from "../../../db/schema";import {env} from "cloudflare:workers";import {eq, lte} from "drizzle-orm";
export async function GET(){const db=getDb();return Response.json({...await syncFeed(),journeys:await listJourneyUpdates(env.DB),families:await db.select().from(families).where(lte(families.id,3)),assignments:await db.select().from(assignments).where(lte(assignments.family,3)),changes:await db.select().from(changes),absences:await db.select().from(absences).where(lte(absences.family,3))});}
export async function POST(req:Request){let x:any;try{x=await req.json();}catch{return Response.json({error:'Invalid request.'},{status:400});}if(!x||typeof x!=='object')return Response.json({error:'Invalid request.'},{status:400});const db=getDb();if(x.type==='journey_details'||x.type==='journey_status'||x.type==='journey_order')return saveJourneyUpdate(env.DB,x);if(x.type==='families'){if(!Array.isArray(x.families)||x.families.length!==3||x.families.some((f:any,i:number)=>f.id!==i+1||typeof f.child!=='string'||!f.child.trim()||f.child.trim().length>50||typeof f.parent!=='string'||f.parent.length>80))return Response.json({error:'Enter three child names (up to 50 characters).'}, {status:400});const names=x.families.map((f:any)=>f.child.trim().toLowerCase());if(new Set(names).size!==3)return Response.json({error:'Use a different name for each child.'},{status:400});await db.batch(x.families.map((f:any)=>db.insert(families).values({id:f.id,child:f.child.trim(),parent:f.parent.trim()}).onConflictDoUpdate({target:families.id,set:{child:f.child.trim(),parent:f.parent.trim()}})) as any);return Response.json({ok:true});}
if(x.type==='attendance'){
if(typeof x.date!=='string'||x.date.length>100||!Number.isInteger(x.family)||x.family<1||x.family>3||typeof x.absent!=='boolean')return Response.json({error:'Invalid attendance'},{status:400});
const practice=await env.DB.prepare("SELECT id FROM practices WHERE key=? AND status='active'").bind(x.date).first();
if(!practice)return Response.json({error:'Practice is unavailable. Refresh the schedule.'},{status:400});
const family=await db.select().from(families).where(eq(families.id,x.family));
if(!family.length)return Response.json({error:'Save player names first.'},{status:400});
const id=x.date+':'+x.family,sql=env.DB;
const log=sql.prepare(`INSERT INTO changes (id,date,direction,previous,next,changed_at)
SELECT ?,?,'attendance',
(SELECT child FROM families WHERE id=?) || CASE WHEN EXISTS(SELECT 1 FROM absences WHERE id=?) THEN ': Not attending' ELSE ': Attending' END,
(SELECT child FROM families WHERE id=?) || ?,?
WHERE EXISTS(SELECT 1 FROM absences WHERE id=?)<>?`).bind(crypto.randomUUID(),x.date,x.family,id,x.family,x.absent?': Not attending':': Attending',new Date().toISOString(),id,Number(x.absent));
const mutation=x.absent?sql.prepare('INSERT INTO absences (id,date,family) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING').bind(id,x.date,x.family):sql.prepare('DELETE FROM absences WHERE id=?').bind(id);
await sql.batch([log,mutation]);return Response.json({ok:true});}
if(typeof x.date!=='string'||x.date.length>100||!['there','back'].includes(x.direction)||!Number.isInteger(x.family)||x.family<0||x.family>3)return Response.json({error:'Invalid assignment'},{status:400});const practice=await env.DB.prepare("SELECT id FROM practices WHERE key=? AND status='active'").bind(x.date).first();if(!practice)return Response.json({error:'Practice is unavailable. Refresh the schedule.'},{status:400});const id=x.date+':'+x.direction;
if(x.family){const f=await db.select().from(families).where(eq(families.id,x.family));if(!f.length)return Response.json({error:'Save child names first.'},{status:400});}
const sql=env.DB;
const log=sql.prepare(`INSERT INTO changes (id,date,direction,previous,next,changed_at)
SELECT ?,?,?,
COALESCE((SELECT child || CASE WHEN parent<>'' THEN ' (' || parent || ')' ELSE '' END FROM families WHERE id=(SELECT family FROM assignments WHERE id=?)),'Unassigned'),
COALESCE((SELECT child || CASE WHEN parent<>'' THEN ' (' || parent || ')' ELSE '' END FROM families WHERE id=?),'Unassigned'),?
WHERE COALESCE((SELECT family FROM assignments WHERE id=?),0)<>?`).bind(crypto.randomUUID(),x.date,x.direction,id,x.family,new Date().toISOString(),id,x.family);
await ensureRideUpdates(sql);
const resetTrip=sql.prepare("UPDATE ride_updates SET family=?,status='scheduled',eta_minutes=NULL,status_at=NULL,updated_at=? WHERE date=? AND direction=? AND family<>?").bind(x.family,new Date().toISOString(),x.date,x.direction,x.family);
const mutation=x.family===0?sql.prepare('DELETE FROM assignments WHERE id=?').bind(id):sql.prepare('INSERT INTO assignments (id,date,direction,family) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET family=excluded.family').bind(id,x.date,x.direction,x.family);
await sql.batch([log,mutation,resetTrip]);return Response.json({ok:true});}