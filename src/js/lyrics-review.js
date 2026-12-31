import {db,auth} from './firebase.js';
import {OWNER_UID} from './auth.js';
import {doc,getDoc,setDoc,deleteDoc} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
const ref=id=>doc(db,'lyricFixes',encodeURIComponent(id));
const draft=id=>doc(db,'users',OWNER_UID,'lyricDrafts',encodeURIComponent(id));
export async function correction(id){
  if(!auth.currentUser)return null;
  try{return (await getDoc(ref(id))).data()||null;}catch{return null;}
}
export async function editCorrection(id,value){
  if(auth.currentUser?.uid!==OWNER_UID)throw Error();
  if(!value){await deleteDoc(ref(id));return;}
  await setDoc(ref(id),value);
}
export async function readDraft(id){
  if(auth.currentUser?.uid!==OWNER_UID)return null;
  return (await getDoc(draft(id))).data();
}
export async function saveDraft(id,value){
  if(auth.currentUser?.uid!==OWNER_UID)throw Error();
  if(value)await setDoc(draft(id),value);else await deleteDoc(draft(id));
}
