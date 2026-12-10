function leaves(doc) {
  const result = [];
  function walk(node, parent, tab) {
    if (!node) return;
    if (node.content) result.push({ node, parent, tab });
    for (const child of node.children ?? []) walk(child, node, tab);
  }
  for (const space of doc?.spaces ?? []) {
    for (const tab of space.tabs ?? []) walk(tab.root, null, tab.id);
  }
  return result;
}

export function parkedChats(doc) {
  return leaves(doc).flatMap(({ node }) => node.hidden && node.content?.props?.zenParked
    ? [node.content.props.zenParked.terminal] : []);
}

export function showTerminal(doc, slot, chat, terminal, placeholder) {
  const nodes = leaves(doc);
  const target = nodes.find(({ node }) => node.id === slot &&
    node.content?.mod === "herdr-zen-chat" && node.content.props?.chat === chat);
  if (!target?.parent || nodes.some(({ node }) => node.content?.terminal === terminal || node.id === placeholder)) return false;
  const { node, parent } = target;
  // The host watches for its chat in the document even while the renderer is hidden.
  // Keep a marker with the original props, outside the visible split geometry.
  parent.children.splice(parent.children.indexOf(node) + 1, 0, {
    ...node, id: placeholder, hidden: true,
    content: { mod: node.content.mod, props: { ...node.content.props, zenParked: { slot, terminal } } },
  });
  node.content = { terminal };
  return true;
}

export function showChat(doc, terminal) {
  const nodes = leaves(doc);
  const marker = nodes.find(({ node }) => node.hidden && node.content?.mod === "herdr-zen-chat"
    && node.content.props?.zenParked?.terminal === terminal);
  if (!marker?.parent) return null;
  const { zenParked, ...props } = marker.node.content.props;
  const slot = nodes.find(({ node }) => node.id === zenParked.slot);
  if (slot && slot.node.content?.terminal !== terminal) return null;
  const content = { mod: marker.node.content.mod, props };
  if (slot) {
    slot.node.content = content;
    marker.parent.children = marker.parent.children.filter(node => node !== marker.node);
  } else {
    // Herdr may remove a terminal pane on exit before its chat has been restored.
    marker.node.id = zenParked.slot;
    marker.node.content = content;
    delete marker.node.hidden;
  }
  return zenParked.slot;
}

export function replaceTerminalWithChat(doc, tab, slot, terminal, content) {
  const nodes = leaves(doc);
  const target = nodes.find(item => item.tab === tab && item.node.id === slot &&
    !item.node.hidden && item.node.content.terminal === terminal);
  if (!target) return null;
  const existing = nodes.filter(({ node }) => node.content.mod === "herdr-zen-chat"
    && node.content.props?.chat === content.props.chat);
  if (!existing.length) {
    target.node.content = content;
    return slot;
  }
  const [owner] = existing;
  if (existing.length !== 1 || owner.tab !== tab || owner.node.hidden || !target.parent) return null;
  target.parent.children = target.parent.children.filter(node => node !== target.node);
  return owner.node.id;
}
