import { Box, Button, Link, Typography } from "@mui/material";
import { styled } from "@mui/material/styles";
import { SwapHoriz as SwapHorizIcon } from "@mui/icons-material";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Page } from "./service";

const SCENE_HEIGHT = 300;
const GROUND = 200; // Distance from the top of the scene to the cliff tops
const SIGN_TOP = 44;
const SIGN_HEIGHT = 56;
const WALK_SECONDS = 3;

// The gorge is a fixed-size drawing. The cliffs either side of it stretch to
// fill the window, or run off the edges of a narrow one.
const Scene = styled("div")(({ theme }) => {
    const rock = theme.palette.mode === "dark" ? "#3a3a3a" : "#dcdcdc";
    return {
        position: "relative",
        height: SCENE_HEIGHT,
        display: "flex",
        justifyContent: "center",
        overflow: "hidden",
        "& .cliff": {
            flex: "1 1 0",
            marginTop: GROUND,
            background: `linear-gradient(${rock}, ${theme.palette.background.default})`,
            borderTop: `2px solid ${theme.palette.text.secondary}`,
        },
        "& svg.gorge": {
            flexShrink: 0,
            fill: "none",
            stroke: theme.palette.text.secondary,
            strokeWidth: 2,
            strokeLinecap: "round",
            strokeLinejoin: "round",
        },
        "& .rock-top": { stopColor: rock },
        "& .rock-bottom": { stopColor: theme.palette.background.default },
        "& .walker": { stroke: theme.palette.text.primary, strokeWidth: 3 },
        "& .backpack": { fill: theme.palette.primary.main, stroke: "none" },
        "& .question": {
            fill: theme.palette.primary.main,
            stroke: "none",
            fontSize: 26,
            fontWeight: 700,
        },
        "& .page": { opacity: 0.45, strokeWidth: 1.5 },

        "@keyframes walk": { from: { transform: "translateX(-150px)" }, to: { transform: "none" } },
        "@keyframes stride": { from: { transform: "rotate(-26deg)" }, to: { transform: "rotate(26deg)" } },
        "@keyframes appear": { from: { opacity: 0, transform: "translateY(8px)" } },
        "@keyframes sway": { from: { transform: "rotate(-3deg)" }, to: { transform: "rotate(4deg)" } },
        "@keyframes drift": { from: { transform: "translateY(-6px)" }, to: { transform: "translateY(8px)" } },
        "@media (prefers-reduced-motion: no-preference)": {
            "& .walker": { animation: `walk ${WALK_SECONDS}s linear` },
            // An even number of strides, so the legs finish where they started
            "& .limb": { animation: `stride ${WALK_SECONDS / 10}s ease-in-out 10 alternate` },
            "& .limb.back": { animationDirection: "alternate-reverse" },
            "& .question": { animation: `appear 0.4s ease-out ${WALK_SECONDS + 0.2}s backwards` },
            "& .rope": { animation: "sway 2.6s ease-in-out infinite alternate" },
            "& .page": { animation: "drift 3.4s ease-in-out infinite alternate" },
        },
    };
});

const Sign = styled("a")(({ theme }) => ({
    position: "absolute",
    top: SIGN_TOP,
    height: SIGN_HEIGHT,
    boxSizing: "border-box",
    maxWidth: "min(300px, 46%)",
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "0 12px 0 8px",
    borderRadius: 6,
    fontSize: 14,
    fontWeight: 600,
    lineHeight: 1.25,
    textDecoration: "none",
    color: theme.palette.primary.contrastText,
    backgroundColor: theme.palette.primary.main,
    // The post holding the sign up
    "&::after": {
        content: '""',
        position: "absolute",
        top: "100%",
        left: "50%",
        width: 4,
        marginLeft: -2,
        height: GROUND - SIGN_TOP - SIGN_HEIGHT,
        backgroundColor: theme.palette.text.secondary,
    },
    "& img": { flexShrink: 0, objectFit: "cover", borderRadius: 4 },
    "& span": {
        display: "-webkit-box",
        WebkitLineClamp: 2,
        WebkitBoxOrient: "vertical",
        overflow: "hidden",
        overflowWrap: "anywhere",
    },
}));

function PageSign({ page, side }: { page: Page; side: "left" | "right" }) {
    return (
        <Sign href={page.link} target="_blank" rel="noopener noreferrer"
            sx={{
                [side]: { xs: 0, md: "12%" },
                // On narrow screens, keep the post clear of the walker
                "&::after": { [side]: { xs: 20, md: "50%" }, ...(side === "right" && { left: "auto" }) },
            }}>
            {page.iconUrl && <img src={page.iconUrl} alt="" width={40} height={40} />}
            <span>{page.title}</span>
        </Sign>
    );
}

/** Half of the snapped bridge, hanging from the left-hand cliff. */
function BrokenBridge() {
    return (
        <>
            <path d="M126,200 V172" strokeWidth={4} />
            <g className="rope" style={{ transformOrigin: "130px 190px" }}>
                <path d="M126,175 C158,180 166,220 162,268" />
                <path d="M130,200 C146,206 148,236 145,272" />
                <path d="M142,208 L155,197 M146,224 L162,216 M147,241 L164,236 M146,258 L163,255" strokeWidth={4} />
            </g>
        </>
    );
}

function Gorge() {
    return (
        <svg className="gorge" width={420} height={SCENE_HEIGHT} viewBox={`0 0 420 ${SCENE_HEIGHT}`} aria-hidden="true">
            <defs>
                <linearGradient id="gorge-rock" x1="0" y1="0" x2="0" y2="1">
                    <stop className="rock-top" offset="0" />
                    <stop className="rock-bottom" offset="1" />
                </linearGradient>
            </defs>

            {[[188, 108, 0], [222, 168, -1.2], [196, 226, -2.3]].map(([x, y, delay]) => (
                <g key={y} transform={`translate(${x} ${y})`}>
                    <g className="page" style={{ animationDelay: `${delay}s` }}>
                        <path d="M0,0 H12 L18,6 V24 H0 Z M12,0 V6 H18 M4,12 H14 M4,17 H14" />
                    </g>
                </g>
            ))}

            {[undefined, "matrix(-1 0 0 1 420 0)"].map((transform, i) => (
                <g key={i} transform={transform}>
                    <path d="M0,200 H134 L126,222 L132,246 L118,270 L122,300 H0 Z" fill="url(#gorge-rock)" stroke="none" />
                    <path d="M0,201 H134 L126,222 L132,246 L118,270" />
                    <BrokenBridge />
                </g>
            ))}

            <g className="walker">
                <path className="limb back" d="M98,178 L94,200" style={{ transformOrigin: "98px 178px" }} />
                <path className="limb" d="M98,178 L102,200" style={{ transformOrigin: "98px 178px" }} />
                <rect className="backpack" x={87} y={158} width={9} height={15} rx={3} />
                <path d="M98,178 V157" />
                <path className="limb back" d="M98,161 L105,173" style={{ transformOrigin: "98px 161px" }} />
                <circle cx={99} cy={149} r={6} />
            </g>
            <text className="question" x={99} y={134} textAnchor="middle">?</text>
        </svg>
    );
}

export function NoPath({ source, target }: { source: Page; target: Page }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const linksToTarget = new URL("https://en.wikipedia.org/w/index.php");
    linksToTarget.searchParams.set("title", "Special:WhatLinksHere");
    linksToTarget.searchParams.set("target", target.title);

    return (
        <Box sx={{ mb: 4 }}>
            <Scene>
                <div className="cliff" />
                <Gorge />
                <div className="cliff" />
                <PageSign page={source} side="left" />
                <PageSign page={target} side="right" />
            </Scene>
            <Box sx={{ maxWidth: 640, mx: "auto", textAlign: "center" }}>
                <Typography variant="h5" component="h2" gutterBottom sx={{ overflowWrap: "anywhere" }}>
                    {t("noPathTitle", { source: source.title, target: target.title })}
                </Typography>
                <Typography color="text.secondary" sx={{ mb: 3 }}>{t("noPathExplanation")}</Typography>
                <Button variant="contained" startIcon={<SwapHorizIcon />}
                    onClick={() => navigate(`/paths/${target.id}/${source.id}`)}>
                    {t("noPathReverse")}
                </Button>
                <Typography variant="body2" sx={{ mt: 2 }}>
                    <Link href={linksToTarget.href} target="_blank" rel="noopener noreferrer">
                        {t("noPathWhatLinksHere", { target: target.title })}
                    </Link>
                </Typography>
            </Box>
        </Box>
    );
}
