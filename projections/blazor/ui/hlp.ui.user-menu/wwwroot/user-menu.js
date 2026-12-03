let nextId=1
const outside=new Map()
export function observeOutside(root,callback){const id=nextId++;const handler=event=>{if(!root.contains(event.target))callback.invokeMethodAsync('OnOutsidePointer')};document.addEventListener('pointerdown',handler,true);outside.set(id,handler);return id}
export function disposeOutside(id){const handler=outside.get(id);if(handler)document.removeEventListener('pointerdown',handler,true);outside.delete(id)}
export function focusFirst(panel,custom){const selector=custom?'button:not([disabled]),a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])':'[role="menuitem"]:not([disabled]):not([aria-disabled="true"])';panel.querySelector(selector)?.focus()}
// By identity: nth-of-type counted same-tag siblings, so mixed links, buttons and separators moved
// focus to the wrong entry. A null identity is the appended Sign out entry.
export function focusItem(panel,id){const target=id==null?panel.querySelector('.hl-user-menu__sign-out'):[...panel.querySelectorAll('[data-hl-item]')].find(element=>element.dataset.hlItem===id);target?.focus()}
// Escape from inside the surface closes it unless a control there already handled the key, and the
// menu marks the Escape it uses handled before the key reaches the document, where an enclosing
// Dialog or Sheet listens and leaves a handled Escape alone (one Escape closes only the menu).
// The mark is made on the panel. A Blazor @onkeydown:preventDefault inside custom content is applied
// later, by Blazor's own document listener, so the panel records a preventDefault call made after
// its mark; the document listener, registered after Blazor's, then leaves the menu open as before.
// In the menu pattern, navigation keys do not scroll the page.
const keys=new Map()
// Tab out of the menu: focus moves to the trigger before the browser's default Tab, so Tab continues
// from there (the closing render may already have removed the focused item) and Shift+Tab stops on it.
// The closing render is synchronous in WebAssembly but arrives later over a Server circuit, so for a
// forward Tab the panel is inert until the default action has run: Tab passes the still-rendered items
// and lands after the menu. It is restored on the next task, in case the host keeps the menu open.
// From the page body no Blazor handler sees the key, so the menu is closed from here. Modified Tabs
// (Ctrl, Alt, Meta) belong to the browser and are left alone.
export function observeKeys(panel,menu,callback,trigger){const id=nextId++;const handler=event=>{if(!panel.contains(event.target)&&!(menu&&event.key==='Tab'&&event.target===document.body))return;if(menu&&event.key==='Tab'){if(event.ctrlKey||event.altKey||event.metaKey)return;if(!event.shiftKey){panel.inert=true;setTimeout(()=>{panel.inert=false})}trigger?.focus();if(event.shiftKey)event.preventDefault();if(event.target===document.body)callback.invokeMethodAsync('OnTabOut');return}if(menu&&['ArrowUp','ArrowDown','Home','End'].includes(event.key))event.preventDefault();if(event.key==='Escape'&&claims.get(event)?.()===false)callback.invokeMethodAsync('OnEscapeKey')};const mark=event=>{if(event.key!=='Escape'||event.defaultPrevented)return;let claimed=false;const prevent=event.preventDefault;event.preventDefault=function(){claimed=true;return prevent.call(this)};prevent.call(event);claims.set(event,()=>claimed)};panel.addEventListener('keydown',mark);document.addEventListener('keydown',handler);keys.set(id,{handler,panel,mark});return id}
const claims=new WeakMap()
export function disposeKeys(id){const entry=keys.get(id);if(entry){document.removeEventListener('keydown',entry.handler);entry.panel.removeEventListener('keydown',entry.mark)}keys.delete(id)}
export function focus(element){element?.focus()}
// The open surface sits in the top layer at fixed coordinates: the placement and alignment rules
// against the trigger, then clamped 8px inside the viewport, as the Tooltip clamps its bubble.
// Must match positionSurface in the React lane (fixture user-menu.viewport-contained).
const margin=8
export function position(trigger,surface,viewport,placement,alignment,rtl){const left=alignment==='center'?trigger.left+(trigger.right-trigger.left-surface.width)/2:(alignment==='inline-start')!==rtl?trigger.left:trigger.right-surface.width;const top=placement==='top'?trigger.top-margin-surface.height:trigger.bottom+margin;const clamp=(start,size,limit)=>Math.max(margin,Math.min(start,limit-margin-size));return{left:clamp(left,surface.width,viewport.width),top:clamp(top,surface.height,viewport.height)}}
// Shows the surface as a manual popover (no ancestor's overflow clips the top layer) and keeps it placed
// while open: on scroll, resize, a change of the surface's size, and a change of its placement or alignment
// (re-rendered as data attributes). The closing render removes the surface, which takes it out of the top layer.
const placed=new Map()
export function place(surface,trigger){const id=nextId++;surface.showPopover?.();const update=()=>{const{width,height}=surface.getBoundingClientRect();const root=document.documentElement;const p=position(trigger.getBoundingClientRect(),{width,height},{width:root.clientWidth,height:root.clientHeight},surface.dataset.placement,surface.dataset.alignment,getComputedStyle(trigger).direction==='rtl');surface.style.left=`${p.left}px`;surface.style.top=`${p.top}px`};update();window.addEventListener('scroll',update,true);window.addEventListener('resize',update);const sized=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(update);sized?.observe(surface);const rules=new MutationObserver(update);rules.observe(surface,{attributeFilter:['data-placement','data-alignment']});placed.set(id,{update,sized,rules});return id}
export function unplace(id){const entry=placed.get(id);if(entry){window.removeEventListener('scroll',entry.update,true);window.removeEventListener('resize',entry.update);entry.sized?.disconnect();entry.rules.disconnect()}placed.delete(id)}
