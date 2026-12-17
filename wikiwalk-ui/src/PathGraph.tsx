import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Button, Tooltip, Typography } from "@mui/material";
import { alpha, styled } from "@mui/material/styles";
import { useTranslation } from "react-i18next";
import { GraphEdge, GraphNode, buildPathGraph, edgeKey } from "./pathGraphLayout";
import { PagePaths } from "./service";

const MIN_HEIGHT = 420;
const BOTTOM_MARGIN = 24;
const MIN_ROW = 30; // Tightest row that still has readable text
const MAX_ROW = 84; // Beyond this, extra space stops helping
const ROW_GAP = 6;
const MAX_NODE_HEIGHT = 56;
const DESCRIPTION_HEIGHT = 44; // Nodes at least this tall show a description
const MIN_NODE_WIDTH = 136;
const MAX_NODE_WIDTH = 300;

const NodeBox = styled("a")(({ theme }) => ({
    position: "absolute",
    boxSizing: "border-box",
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "0 8px",
    overflow: "hidden",
    font: "inherit",
    fontSize: 13,
    lineHeight: 1.25,
    textAlign: "left",
    textDecoration: "none",
    color: theme.palette.text.primary,
    backgroundColor: theme.palette.background.paper,
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: 6,
    cursor: "pointer",
    transition: "opacity 120ms, border-color 120ms",
    "&[data-kind=endpoint]": {
        color: theme.palette.primary.contrastText,
        backgroundColor: theme.palette.primary.main,
        borderColor: theme.palette.primary.main,
        fontWeight: 600,
    },
    "&[data-kind=more]": {
        justifyContent: "center",
        borderStyle: "dashed",
        color: theme.palette.text.secondary,
    },
    "&[data-state=on]": { borderColor: theme.palette.primary.main },
    "&[data-state=off]": { opacity: 0.2 },
    "&:focus-visible": { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 1 },
    "& img": { flexShrink: 0, objectFit: "cover", borderRadius: 4 },
    "& .text": { minWidth: 0 },
    "& .text > *": { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    "& .description": { fontSize: 11, fontWeight: 400, opacity: 0.75 },
}));

// Styled once here, not per edge: there can be hundreds, redrawn while scrolling
const EdgeLayer = styled("svg")(({ theme }) => ({
    position: "absolute",
    inset: 0,
    fill: "none",
    stroke: alpha(theme.palette.text.primary, 0.22),
    "& path": { transition: "opacity 120ms" },
    "& path[data-state=on]": { stroke: theme.palette.primary.main, opacity: 0.8 },
    "& path[data-state=off]": { opacity: 0.2 },
}));

/** Measures the container's width and the height left below it in the window. */
function useAvailableSpace() {
    const ref = useRef<HTMLDivElement>(null);
    const [space, setSpace] = useState({ width: 0, height: MIN_HEIGHT });

    useLayoutEffect(() => {
        const element = ref.current;
        if (!element) return;
        const measure = () => {
            const top = element.getBoundingClientRect().top + window.scrollY;
            const width = element.clientWidth;
            const height = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight - top - BOTTOM_MARGIN));
            setSpace(old => old.width === width && old.height === height ? old : { width, height });
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        window.addEventListener("resize", measure);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, []);

    return { ref, ...space };
}

/**
 * Where to draw the source and target: centred, unless the graph is taller than
 * the window, in which case they follow the part that is scrolled into view.
 */
function useEndpointY(ref: React.RefObject<HTMLElement>, height: number) {
    const [y, setY] = useState(height / 2);

    useEffect(() => {
        let frame = 0;
        const update = () => {
            const top = ref.current?.getBoundingClientRect().top ?? 0;
            const visibleTop = Math.max(0, -top);
            const visibleBottom = Math.min(height, window.innerHeight - top);
            const margin = MAX_NODE_HEIGHT;
            const centre = (visibleTop + visibleBottom) / 2;
            setY(height <= window.innerHeight
                ? height / 2
                : Math.min(height - margin, Math.max(margin, centre)));
        };
        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(update);
        };
        update();
        window.addEventListener("scroll", schedule, { passive: true });
        window.addEventListener("resize", schedule);
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener("scroll", schedule);
            window.removeEventListener("resize", schedule);
        };
    }, [ref, height]);

    return y;
}

export function PathGraph({ paths: { paths } }: { paths: PagePaths }) {
    const { t } = useTranslation();
    const { ref, width, height: availableHeight } = useAvailableSpace();
    const [expanded, setExpanded] = useState(false);
    const [activeKey, setActiveKey] = useState<string | null>(null);

    const maxRows = expanded ? Infinity : Math.floor(availableHeight / MIN_ROW);
    const graph = useMemo(() => buildPathGraph(paths, maxRows), [paths, maxRows]);

    const layout = useMemo(() => {
        const columns = graph.layers.length;
        const gap = width < 700 ? 40 : 90;
        const nodeWidth = Math.min(MAX_NODE_WIDTH,
            Math.max(MIN_NODE_WIDTH, (width - gap * (columns - 1)) / columns));
        // Narrow screens scroll sideways rather than squashing the columns
        const graphWidth = Math.max(width, nodeWidth * columns + gap * (columns - 1));
        const step = columns > 1 ? (graphWidth - nodeWidth) / (columns - 1) : 0;

        const rows = Math.max(...graph.layers.map(layer => layer.length));
        const rowHeight = Math.min(MAX_ROW, Math.max(MIN_ROW, availableHeight / rows));
        const height = Math.max(rows * rowHeight, MAX_ROW * 2);

        const boxes = new Map<string, { x: number; y: number; height: number }>();
        graph.layers.forEach((layer, depth) => {
            // Shorter columns spread out, so each one uses the full height
            const pitch = height / layer.length;
            const nodeHeight = Math.min(MAX_NODE_HEIGHT, pitch - ROW_GAP);
            layer.forEach((node, i) => boxes.set(node.key, {
                x: depth * step,
                y: (i + 0.5) * pitch,
                height: nodeHeight,
            }));
        });
        return { nodeWidth, graphWidth, height, boxes };
    }, [graph, width, availableHeight]);

    // Everything on a path through the active node
    const highlighted = useMemo(() => {
        if (!activeKey) return null;
        const keys = new Set<string>();
        for (const route of graph.routes) {
            if (!route.includes(activeKey)) continue;
            route.forEach((key, i) => {
                keys.add(key);
                if (i > 0) keys.add(edgeKey(route[i - 1], key));
            });
        }
        return keys.size > 0 ? keys : null;
    }, [graph, activeKey]);

    const endpointY = useEndpointY(ref, layout.height);
    const lastDepth = graph.layers.length - 1;
    const isEndpoint = (depth: number) => depth === 0 || depth === lastDepth;

    const stateOf = (key: string) =>
        highlighted ? (highlighted.has(key) ? "on" : "off") : undefined;

    const renderNode = (node: GraphNode, y?: number) => {
        const box = layout.boxes.get(node.key)!;
        const common = {
            "data-state": stateOf(node.key),
            style: {
                left: box.x,
                top: (y ?? box.y) - box.height / 2,
                width: layout.nodeWidth,
                height: box.height,
            },
            onMouseEnter: () => setActiveKey(node.key),
            onMouseLeave: () => setActiveKey(null),
            onFocus: () => setActiveKey(node.key),
            onBlur: () => setActiveKey(null),
        };
        const { page } = node;
        if (!page) {
            return (
                <NodeBox key={node.key} as="button" type="button" data-kind="more" {...common}
                    onClick={() => { setActiveKey(null); setExpanded(true); }}>
                    {t("graphMorePages", { pages: node.size })}
                </NodeBox>
            );
        }
        const imageSize = Math.min(40, box.height - 8);
        return (
            <Tooltip key={node.key} enterDelay={400} disableInteractive title={
                <>
                    <strong>{page.title}</strong>
                    {page.description && <div>{page.description}</div>}
                    <div>{t("graphPathShare", { paths: node.pathCount, total: paths.length })}</div>
                </>
            }>
                <NodeBox href={page.link} target="_blank" rel="noopener noreferrer"
                    data-kind={isEndpoint(node.depth) ? "endpoint" : "page"} {...common}>
                    {page.iconUrl && <img src={page.iconUrl} alt="" width={imageSize} height={imageSize} />}
                    <span className="text">
                        <span>{page.title}</span>
                        {page.description && box.height >= DESCRIPTION_HEIGHT &&
                            <span className="description">{page.description}</span>}
                    </span>
                </NodeBox>
            </Tooltip>
        );
    };

    const renderEdge = (edge: GraphEdge, y?: number) => {
        const from = layout.boxes.get(edge.source)!;
        const to = layout.boxes.get(edge.target)!;
        const fromY = endpointKeys.has(edge.source) ? y ?? from.y : from.y;
        const toY = endpointKeys.has(edge.target) ? y ?? to.y : to.y;
        const x1 = from.x + layout.nodeWidth;
        const middle = (x1 + to.x) / 2;
        return (
            <path key={edge.key} data-state={stateOf(edge.key)}
                strokeWidth={Math.min(5, 1.25 + Math.log2(edge.pathCount) / 2)}
                d={`M${x1},${fromY} C${middle},${fromY} ${middle},${toY} ${to.x},${toY}`} />
        );
    };

    // Only the endpoints and their edges move on scroll, so the rest is reused
    const endpointKeys = new Set(graph.layers.filter((_, i) => isEndpoint(i)).flat().map(node => node.key));
    const touchesEndpoint = (edge: GraphEdge) => endpointKeys.has(edge.source) || endpointKeys.has(edge.target);
    // When scrolling a tall graph, skip edges to pages that are out of view: they
    // would only pile up into a solid band
    const isVisibleEndpointEdge = (edge: GraphEdge) => {
        if (!touchesEndpoint(edge)) return false;
        if (layout.height <= window.innerHeight || highlighted?.has(edge.key)) return true;
        return [edge.source, edge.target].every(key => endpointKeys.has(key) ||
            Math.abs(layout.boxes.get(key)!.y - endpointY) < window.innerHeight * 0.6);
    };
    const innerNodes = useMemo(
        () => graph.layers.slice(1, -1).flat().map(node => renderNode(node)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [graph, layout, highlighted, t]
    );
    const innerEdges = useMemo(
        () => graph.edges.filter(edge => !touchesEndpoint(edge)).map(edge => renderEdge(edge)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [graph, layout, highlighted]
    );

    // A page linked to itself has no steps to draw
    if (graph.layers.length < 2) return null;

    return (
        <Box sx={{ mb: 3 }}>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 32, mb: 1 }}>
                <Typography variant="caption" color="text.secondary">{t("graphHint")}</Typography>
                {expanded && <Button size="small" onClick={() => setExpanded(false)}>{t("graphShowFewer")}</Button>}
            </Box>
            <Box ref={ref} sx={{ overflowX: "auto", overflowY: "hidden" }}>
                {width > 0 && (
                    <Box sx={{ position: "relative" }} style={{ width: layout.graphWidth, height: layout.height }}>
                        <EdgeLayer width={layout.graphWidth} height={layout.height} aria-hidden="true">
                            {innerEdges}
                            {graph.edges.filter(isVisibleEndpointEdge).map(edge => renderEdge(edge, endpointY))}
                        </EdgeLayer>
                        {graph.layers[0].map(node => renderNode(node, endpointY))}
                        {innerNodes}
                        {graph.layers[lastDepth].map(node => renderNode(node, endpointY))}
                    </Box>
                )}
            </Box>
        </Box>
    );
}
