/* Compare snapshots as data; never render imported markup or attachment payloads. */
(() => {
  'use strict';
  const names={title:'Название',name:'Имя',stage:'Стадия',priority:'Приоритет',project:'Проект',type:'Тип',due:'Срок',follow:'Напоминание',plan:'План',context:'Контекст',done:'Что сделано',next:'Следующий шаг',notes:'Заметки',files:'Вложения',events:'История',text:'Текст',topic:'Тема',kind:'Вид',links:'Ссылки',steps:'Пункты инструкции',assignments:'Поручения',senders:'Отправители',updated:'Дата изменения',created:'Дата создания',source:'Источник',from:'От кого',sent:'Кому отправлено',waitFor:'От кого ждём',expect:'Что ждём',depends:'Зависимость',sigma:'Сигма',alpha:'Альфа',team:'Команда'};
  names.personnelNumber='Табельный номер';
  names.middleName='Отчество';
  names.workStages='Этапы и фактическое время';
  names.teamMembers='Команда задачи';
  names.email='Почта';
  const own=(x,k)=>Object.hasOwn(x,k);
  Object.assign(names,{name:'Полное имя',firstName:'Имя',lastName:'Фамилия',position:'Должность',comment:'По каким вопросам обращаться',mobile:'Мобильный телефон',sberChat:'СберЧат',sigma:'Сигма-адрес',alpha:'Альфа-адрес'});
  function equal(a,b){
    if(a===b)return true;
    if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
    const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>own(b,k)&&equal(a[k],b[k]));
  }
  function section(title,before,after){
    const old=new Map(before.map(x=>[x.id,x])), next=new Map(after.map(x=>[x.id,x]));
    const added=[], removed=[], changed=[];
    for(const [id,b] of next){
      const a=old.get(id);
      if(!a)added.push(b);
      else if(!equal(a,b))changed.push({a,b,fields:[...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>!equal(a[k],b[k]))});
    }
    for(const [id,a] of old)if(!next.has(id))removed.push(a);
    const shared=items=>items.filter(x=>old.has(x.id)&&next.has(x.id)).map(x=>x.id);
    return {title,added,removed,changed,reordered:!equal(shared(before),shared(after))};
  }
  const element=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
  const title=x=>x.title||x.name||x.id;
  function describe(field,value){
    if(value===undefined||value===null||value==='')return '—';
    if(field==='personnelNumber')return ReliefContacts.displayPersonnelNumber(value);
    if(field==='files')return value.map(f=>f.name).join(', ')||'Нет файлов';
    if(field==='events')return `Записей: ${value.length}`;
    if(['updated','created'].includes(field))return new Date(value).toLocaleString('ru-RU');
    const text=typeof value==='object'?JSON.stringify(value,null,2):String(value);
    return text.length>500?`${text.slice(0,500)}…`:text;
  }
  function render(target,sections,left,right){
    target.replaceChildren(element('h4','Что изменится'));
    target.append(element('p',`${left} → ${right}. Сравнение по идентификаторам записей.`));
    for(const group of sections){
      const {added,removed,changed,reordered}=group;
      const box=element('section');box.append(element('strong',`${group.title}: добавится ${added.length}, исчезнет ${removed.length}, изменится ${changed.length}`));
      if(reordered)box.append(element('p','Изменится порядок записей.'));
      const list=element('ul');
      for(const [label,rows] of [['Добавится',added],['Исчезнет',removed]])for(const row of rows){const li=element('li',`${label}: `);li.append(element('b',title(row)));list.append(li);}
      for(const {a,b,fields} of changed){
        const exp=element('details');exp.append(element('summary',`${title(b)} — ${fields.map(k=>names[k]||k).join(', ')}`));
        for(const k of fields){
          const part=element('div');part.className='backup-diff-field';
          part.append(element('strong',names[k]||k));
          const old=describe(k,a[k]), next=describe(k,b[k]);
          part.append(element('pre',`${left}: ${old}`),element('pre',`${right}: ${next}`));
          if(old===next)part.append(element('small','Содержимое отличается, хотя краткое представление совпадает.'));
          exp.append(part);
        }
        const li=element('li');li.append(exp);list.append(li);
      }
      if(list.childNodes.length)box.append(list);else if(!reordered)box.append(element('p','Нет различий.'));
      target.append(box);
    }
  }
  window.ReliefBackupDiff={equal,section,render};
})();
