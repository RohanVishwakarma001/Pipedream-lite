'use client';

import { memo } from 'react';
import { type NodeProps } from 'reactflow';
import { BaseNode, type NodeData } from './BaseNode';

export const TriggerNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="webhook_trigger" data={data} selected={selected} showTargetHandle={false}>
    {Boolean(data.config.method) && `${String(data.config.method)} /webhook`}
  </BaseNode>
));
TriggerNode.displayName = 'TriggerNode';

export const HttpNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="http_request" data={data} selected={selected}>
    {Boolean(data.config.url) && (
      <span title={String(data.config.url)}>
        {String(data.config.httpMethod || 'GET')} {String(data.config.url).replace(/^https?:\/\//, '')}
      </span>
    )}
  </BaseNode>
));
HttpNode.displayName = 'HttpNode';

export const TransformNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="transform" data={data} selected={selected}>
    {data.config.mode === 'template' ? 'JSON template' : 'JavaScript'}
  </BaseNode>
));
TransformNode.displayName = 'TransformNode';

export const FilterNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode
    nodeType="filter"
    data={data}
    selected={selected}
    extraSourceHandles={[
      { id: 'true', label: 'true' },
      { id: 'false', label: 'false' },
    ]}
  >
    {Boolean(data.config.condition) && (
      <span title={String(data.config.condition)}>
        {String(data.config.condition).replace(/^return\s+/, '').slice(0, 40)}
      </span>
    )}
  </BaseNode>
));
FilterNode.displayName = 'FilterNode';

export const DelayNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="delay" data={data} selected={selected}>
    {data.config.delayMs !== undefined && `wait ${Number(data.config.delayMs) / 1000}s`}
  </BaseNode>
));
DelayNode.displayName = 'DelayNode';

export const SlackNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="slack_notify" data={data} selected={selected}>
    {Boolean(data.config.slackMessage) && String(data.config.slackMessage).slice(0, 50)}
  </BaseNode>
));
SlackNode.displayName = 'SlackNode';

export const LogNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="log" data={data} selected={selected}>
    {Boolean(data.config.message) && String(data.config.message)}
  </BaseNode>
));
LogNode.displayName = 'LogNode';

export const EmailNode = memo(({ data, selected }: NodeProps<NodeData>) => (
  <BaseNode nodeType="email" data={data} selected={selected}>
    {Boolean(data.config.to) && `to ${String(data.config.to)}`}
  </BaseNode>
));
EmailNode.displayName = 'EmailNode';

export const nodeTypes = {
  webhook_trigger: TriggerNode,
  http_request: HttpNode,
  transform: TransformNode,
  filter: FilterNode,
  delay: DelayNode,
  slack_notify: SlackNode,
  log: LogNode,
  email: EmailNode,
};
