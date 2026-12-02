import { useEffect, useRef } from 'react';
import cytoscape from 'cytoscape';

export interface CytoNodeInput {
  id: string;
  label: string;
  color: string;
  borderColor?: string;
  size?: number;
  subtitle?: string;
  shape?: 'ellipse' | 'round-rectangle' | 'diamond';
}

export interface CytoEdgeInput {
  id: string;
  source: string;
  target: string;
  label?: string;
  color?: string;
  dashed?: boolean;
}

interface Props {
  nodes: CytoNodeInput[];
  edges: CytoEdgeInput[];
  layoutName: 'cose' | 'breadthfirst' | 'circle' | 'concentric';
  heightClass?: string;
  onSelectNode?: (nodeId: string) => void;
}

export function CytoscapeGraph({
  nodes,
  edges,
  layoutName,
  heightClass = 'h-[480px]',
  onSelectNode,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const elements: cytoscape.ElementDefinition[] = [
      ...nodes.map((n) => ({
        data: {
          id: n.id,
          label: n.label,
          color: n.color,
          borderColor: n.borderColor || '#0f172a',
          size: n.size || 38,
          shape: n.shape || 'round-rectangle',
        },
      })),
      ...edges.map((e) => ({
        data: {
          id: e.id,
          source: e.source,
          target: e.target,
          label: e.label || '',
          color: e.color || '#94a3b8',
          lineStyle: e.dashed ? 'dashed' : 'solid',
        },
      })),
    ];

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': 'data(color)',
            'border-width': 2,
            'border-color': 'data(borderColor)',
            label: 'data(label)',
            color: '#0f172a',
            'font-size': 11,
            'font-family': 'JetBrains Mono, monospace',
            'font-weight': 600,
            'text-valign': 'bottom',
            'text-margin-y': 6,
            'text-background-color': '#ffffff',
            'text-background-opacity': 0.85,
            'text-background-padding': '2px',
            width: 'data(size)',
            height: 'data(size)',
            shape: 'data(shape)' as cytoscape.Css.NodeShape,
          },
        },
        {
          selector: 'node:selected',
          style: {
            'border-width': 4,
            'border-color': '#0284c7',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 2,
            'line-color': 'data(color)',
            'target-arrow-color': 'data(color)',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
            'line-style': 'data(lineStyle)' as cytoscape.Css.LineStyle,
            label: 'data(label)',
            'font-size': 9,
            'font-family': 'JetBrains Mono, monospace',
            color: '#475569',
            'text-rotation': 'autorotate',
            'text-background-color': '#f8fafc',
            'text-background-opacity': 0.85,
          },
        },
      ],
      layout: {
        name: layoutName,
        animate: false,
        padding: 30,
        ...(layoutName === 'breadthfirst' ? { directed: true, spacingFactor: 1.35 } : {}),
        ...(layoutName === 'cose' ? { idealEdgeLength: 110, nodeRepulsion: 6000 } : {}),
      } as cytoscape.LayoutOptions,
    });

    cy.on('tap', 'node', (evt) => {
      const nodeId = evt.target.id();
      onSelectNode?.(nodeId);
    });

    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [nodes, edges, layoutName, onSelectNode]);

  return (
    <div className="relative rounded-xl border border-slate-200 bg-slate-50 overflow-hidden">
      <div ref={containerRef} className={`w-full ${heightClass}`} />
      <div className="absolute top-3 right-3 flex gap-1.5">
        <button
          type="button"
          onClick={() => cyRef.current?.fit(undefined, 30)}
          className="rounded-md border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-mono font-semibold text-slate-700 shadow-xs hover:bg-white cursor-pointer"
        >
          Fit
        </button>
        <button
          type="button"
          onClick={() => cyRef.current?.zoom((cyRef.current?.zoom() || 1) * 1.2)}
          className="rounded-md border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-mono font-semibold text-slate-700 shadow-xs hover:bg-white cursor-pointer"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => cyRef.current?.zoom((cyRef.current?.zoom() || 1) * 0.8)}
          className="rounded-md border border-slate-300 bg-white/90 px-2.5 py-1 text-xs font-mono font-semibold text-slate-700 shadow-xs hover:bg-white cursor-pointer"
        >
          -
        </button>
      </div>
    </div>
  );
}
