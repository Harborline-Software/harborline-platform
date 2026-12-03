import type {Meta,StoryObj} from '@storybook/react-vite'
import type {ReactNode} from 'react'
import {ConversationList,ConversationListGroup,ConversationListIcon,ConversationListItem,ConversationListPreview,ConversationListStatus,ConversationListTime,ConversationListTitle,ConversationListUnread,HarborlineLocaleProvider,IconButton,type ConversationState} from '@harborline-software/ui-react'
type Id='conversation-list.rows'|'conversation-list.states'|'conversation-list.locale-ar'|'conversation-list.invalid'|'conversation-list.theme-light'|'conversation-list.theme-dark'|'conversation-list.content'
const svg=(d:string)=><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={d}/></svg>
const box=svg('M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10'),users=svg('M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M18 14a6 6 0 0 1 4 7'),place=svg('M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5'),more=svg('M5 12h.01M12 12h.01M19 12h.01')
type Row={id:string;icon:ReactNode;title:string;time:string;preview:string;status?:string;state?:ConversationState;unread?:number;current?:boolean}
const en={waiting:'Waiting on you',active:'Active',settled:'Settled',more:(t:string)=>`More for ${t}`,unread:(n:number)=>`${n} unread`}
const ar={waiting:'بانتظارك',active:'نشطة',settled:'محسومة',more:(t:string)=>`المزيد لـ ${t}`,unread:(n:number)=>`${n} غير مقروءة`}
const screenshot:Row={id:'ahu-03',icon:box,title:'AHU-03 · Air handling unit 3',time:'10:00 AM',preview:'J. Kim: Morgan, can you look at AHU-03 before the noon walk-through?',state:'waiting',current:true}
const groups=(rtl:boolean):[string,Row[]][]=>rtl?[
  [ar.waiting,[{id:'ahu-03',icon:box,title:'AHU-03 · وحدة مناولة الهواء 3',time:'10:00 ص',preview:'ج. كيم: مورغان، هل يمكنك فحص AHU-03؟',state:'waiting',unread:2,current:true}]],
  [ar.active,[{id:'north',icon:place,title:'الرصيف الشمالي',time:'9:12 ص',preview:'أنت: سأرسل الصور بعد الجولة.',unread:3},{id:'crew',icon:users,title:'فريق الصيانة',time:'أمس',preview:'ر. أوكافور: تم تحديث جدول المناوبات.'}]],
  [ar.settled,[{id:'pump-4',icon:box,title:'P-04 · مضخة التبريد 4',time:'الإثنين',status:'محسومة',preview:'تم استبدال الحزام.',state:'settled'}]],
]:[
  [en.waiting,[{...screenshot,unread:2}]],
  [en.active,[{id:'north',icon:place,title:'North Pier',time:'9:12 AM',preview:'You: I will send the photos after the walk.',unread:3},{id:'crew',icon:users,title:'Maintenance crew',time:'Yesterday',preview:'R. Okafor: The shift rota is updated.'}]],
  [en.settled,[{id:'pump-4',icon:box,title:'P-04 · Chilled water pump 4',time:'Mon',status:'Settled',preview:'Replaced the drive belt.',state:'settled'}]],
]
function Item({row,words}:{row:Row;words:typeof en}){return <ConversationListItem current={row.current} state={row.state} onSelect={()=>{}} actions={<IconButton aria-label={words.more(row.title)} variant="ghost" size="sm">{more}</IconButton>}><ConversationListIcon>{row.icon}</ConversationListIcon><ConversationListTitle>{row.title}</ConversationListTitle><ConversationListTime>{row.time}</ConversationListTime><ConversationListPreview>{row.status?<ConversationListStatus>{row.status}</ConversationListStatus>:null}{row.preview}</ConversationListPreview>{row.unread?<ConversationListUnread count={row.unread}>{words.unread(row.unread)}</ConversationListUnread>:null}</ConversationListItem>}
function List({rtl}:{rtl:boolean}){return <ConversationList>{groups(rtl).map(([heading,rows])=><ConversationListGroup key={heading} heading={heading}>{rows.map(row=><Item key={row.id} row={row} words={rtl?ar:en}/>)}</ConversationListGroup>)}</ConversationList>}
const long:Row={id:'long',icon:box,title:'Awaiting third-party structural certification review for the north pier crane rail extension, bays 4 to 9',time:'12/28/2026',preview:'Ordnance Survey — Niño Ångström: Bay 4 <grid C-7> & 8 needs the revised load table before anyone signs it off.',unread:128}
function Body({scenarioId}:{scenarioId:Id}){
  if(scenarioId==='conversation-list.rows')return <ConversationList><ConversationListGroup heading={en.waiting}><Item row={screenshot} words={en}/></ConversationListGroup></ConversationList>
  if(scenarioId==='conversation-list.content')return <ConversationList><ConversationListGroup heading={en.active}><Item row={long} words={en}/></ConversationListGroup></ConversationList>
  if(scenarioId==='conversation-list.locale-ar')return <HarborlineLocaleProvider locale="ar-SA"><List rtl/></HarborlineLocaleProvider>
  if(scenarioId==='conversation-list.invalid')return <><List rtl={false}/><p>Rejected: an Unread count of 0 (unread-count-invalid); a group with no heading (group-heading-required).</p></>
  return <List rtl={false}/>
}
function Scene({scenarioId}:{scenarioId:Id}){const rtl=scenarioId==='conversation-list.locale-ar';const dark=scenarioId==='conversation-list.theme-dark';return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={dark?'dark':undefined} dir={rtl?'rtl':undefined}><div className="hl-gallery-stage" style={{maxWidth:360}}><Body scenarioId={scenarioId}/></div></section>}
const meta={title:'Platform/Conversation List',component:Scene,parameters:{layout:'padded',controls:{disable:true}}} satisfies Meta<typeof Scene>;export default meta;type Story=StoryObj<typeof meta>
export const Rows:Story={name:'Threads',args:{scenarioId:'conversation-list.rows'}};export const States:Story={name:'Waiting, unread and settled',args:{scenarioId:'conversation-list.states'}};export const Arabic:Story={name:'Arabic, right to left',args:{scenarioId:'conversation-list.locale-ar'}};export const Invalid:Story={name:'Input validation',args:{scenarioId:'conversation-list.invalid'}};export const Light:Story={name:'Light theme',args:{scenarioId:'conversation-list.theme-light'}};export const Dark:Story={name:'Dark theme',args:{scenarioId:'conversation-list.theme-dark'}}
;export const Content:Story={name:'Content resilience',args:{scenarioId:'conversation-list.content'}}
