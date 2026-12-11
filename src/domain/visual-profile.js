export const visualGenders=['neutral','female','male']
export function normalizeVisualGender(value){
  if(value==null)return 'neutral'
  if(!visualGenders.includes(value))throw Object.assign(new Error('Escolha uma representação visual válida.'),{statusCode:400})
  return value
}
