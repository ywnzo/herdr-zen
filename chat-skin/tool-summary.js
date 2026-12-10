export function workLabel(items, children) {
  let count = 0;
  const stack = [...items];
  while (stack.length) {
    const item = stack.pop();
    if (item.kind === "tool") count++;
    for (const child of children.get(item.id) ?? []) stack.push(child);
  }
  return `${count} ${count === 1 ? "tool" : "tools"} called`;
}
