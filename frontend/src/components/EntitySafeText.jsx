import { createElement } from 'react';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" };

function decodeKnownEntities(value) {
  return value.replace(/&(?:amp|lt|gt|quot|apos|#39);/gi, (entity) => (
    ENTITIES[entity.slice(1, -1).toLowerCase()] ?? entity
  ));
}

export default function EntitySafeText({ as = 'span', children, ...props }) {
  const value = typeof children === 'string' ? decodeKnownEntities(children) : children;
  return createElement(as, props, value);
}
