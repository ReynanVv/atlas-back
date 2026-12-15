export function paginationOffset(value) {
  return Math.min(100000,Math.max(0,Number.parseInt(value,10)||0))
}
export function pageRows(res,rows,offset,limit) {
  if(rows.length>limit)res.setHeader('X-Atlas-Next-Offset',String(offset+limit))
  return rows.slice(0,limit)
}
