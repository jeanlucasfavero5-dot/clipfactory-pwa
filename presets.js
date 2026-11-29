"use strict";

const COLOR_SWATCHES = [
  "#ffffff", "#ffd166", "#22c55e", "#4ade80", "#38bdf8",
  "#60a5fa", "#f97316", "#ef4444", "#ec4899", "#a855f7",
  "#000000", "#07140e"
];

const BG_SWATCHES = [
  "#000000", "#07140e", "#0f5132", "#146c43", "#198754",
  "#1e3a8a", "#7f1d1d", "#78350f", "#4c1d95", "#ffffff"
];

const CAP_PRESETS = [
  { name: "Neon Verde", font: "Anton", color: "#4ade80", bg: "glow", bgColor: "#22c55e", anim: "pop" },
  { name: "Ouro Impacto", font: "Bebas Neue", color: "#ffd166", bg: "outline", bgColor: "#000000", anim: "pop" },
  { name: "Karaoke Esmeralda", font: "Montserrat", color: "#ffffff", bg: "karaoke", bgColor: "#198754", anim: "pulse" },
  { name: "Caixa Escura", font: "Archivo Black", color: "#e9fff2", bg: "box", bgColor: "#07140e", anim: "slideup" },
  { name: "Faixa Turbo", font: "Anton", color: "#ffffff", bg: "highlight", bgColor: "#146c43", anim: "slideup" },
  { name: "Barra Clássica", font: "Poppins", color: "#ffffff", bg: "bar", bgColor: "#000000", anim: "fade" },
  { name: "HQ Gamer", font: "Bangers", color: "#ffd166", bg: "outline", bgColor: "#000000", anim: "shake" },
  { name: "Arcade Luck", font: "Luckiest Guy", color: "#4ade80", bg: "shadow", bgColor: "#000000", anim: "pop" },
  { name: "Marker Rua", font: "Permanent Marker", color: "#ffffff", bg: "glow", bgColor: "#16a34a", anim: "typewriter" },
  { name: "Righteous Neon", font: "Righteous", color: "#38bdf8", bg: "glow", bgColor: "#2563eb", anim: "pulse" },
  { name: "Oswald Limpo", font: "Oswald", color: "#e9fff2", bg: "outline", bgColor: "#07140e", anim: "fade" },
  { name: "Gradiente Elite", font: "Montserrat", color: "#ffffff", bg: "gradient", bgColor: "#0f5132", anim: "zoomout" },
  { name: "Alerta Vermelho", font: "Anton", color: "#ffffff", bg: "highlight", bgColor: "#991b1b", anim: "shake" },
  { name: "Fogo Laranja", font: "Bebas Neue", color: "#fed7aa", bg: "box", bgColor: "#7c2d12", anim: "pop" },
  { name: "Cyber Roxo", font: "Righteous", color: "#f3e8ff", bg: "glow", bgColor: "#7e22ce", anim: "pulse" },
  { name: "Rosa Clash", font: "Luckiest Guy", color: "#fce7f3", bg: "outline", bgColor: "#831843", anim: "pop" },
  { name: "Ciano Rush", font: "Archivo Black", color: "#e0f2fe", bg: "bar", bgColor: "#0c4a6e", anim: "slideup" },
  { name: "Sombra Dupla", font: "Montserrat", color: "#ffd166", bg: "gradient", bgColor: "#000000", anim: "fade" },
  { name: "Digitação Clip", font: "Poppins", color: "#86efac", bg: "box", bgColor: "#030705", anim: "typewriter" },
  { name: "Zoom Pro", font: "Anton", color: "#ffffff", bg: "outline", bgColor: "#000000", anim: "zoomout" },
  { name: "Pulseira Verde", font: "Oswald", color: "#bbf7d0", bg: "highlight", bgColor: "#0f5132", anim: "pulse" },
  { name: "Estouro HQ", font: "Bangers", color: "#ffffff", bg: "box", bgColor: "#146c43", anim: "pop" },
  { name: "Noite Dark", font: "Montserrat", color: "#e9fff2", bg: "bar", bgColor: "#07140e", anim: "fade" },
  { name: "Dourado Luxo", font: "Bebas Neue", color: "#fde047", bg: "gradient", bgColor: "#14532d", anim: "slideup" },
  { name: "Tremor Clutch", font: "Archivo Black", color: "#fca5a5", bg: "outline", bgColor: "#000000", anim: "shake" },
  { name: "Brilho Esmeralda", font: "Righteous", color: "#6ee7b7", bg: "glow", bgColor: "#059669", anim: "pop" },
  { name: "Linha Direta", font: "Poppins", color: "#ffffff", bg: "outline", bgColor: "#000000", anim: "none" },
  { name: "Karaoke Ouro", font: "Montserrat", color: "#fef08a", bg: "karaoke", bgColor: "#78350f", anim: "pulse" },
  { name: "Karaoke Ciano", font: "Montserrat", color: "#bae6fd", bg: "karaoke", bgColor: "#1e3a8a", anim: "pulse" },
  { name: "Karaoke Roxo", font: "Montserrat", color: "#e9d5ff", bg: "karaoke", bgColor: "#4c1d95", anim: "pulse" },
  { name: "Placa Verde", font: "Bebas Neue", color: "#030705", bg: "highlight", bgColor: "#4ade80", anim: "pop" },
  { name: "Placa Amarela", font: "Anton", color: "#030705", bg: "highlight", bgColor: "#ffd166", anim: "pop" },
  { name: "Placa Branca", font: "Archivo Black", color: "#030705", bg: "highlight", bgColor: "#ffffff", anim: "slideup" },
  { name: "Foco Total", font: "Oswald", color: "#ffffff", bg: "shadow", bgColor: "#000000", anim: "zoomout" },
  { name: "Squad Highlight", font: "Luckiest Guy", color: "#ffd166", bg: "box", bgColor: "#07140e", anim: "pop" },
  { name: "Solo Carry", font: "Bangers", color: "#4ade80", bg: "shadow", bgColor: "#000000", anim: "shake" },
  { name: "Tempo Real", font: "Poppins", color: "#e9fff2", bg: "bar", bgColor: "#146c43", anim: "typewriter" },
  { name: "Cortes Top", font: "Anton", color: "#86efac", bg: "outline", bgColor: "#07140e", anim: "slideup" },
  { name: "Tropa Ativa", font: "Righteous", color: "#ffffff", bg: "gradient", bgColor: "#198754", anim: "pop" },
  { name: "Radar Viral", font: "Bebas Neue", color: "#38bdf8", bg: "box", bgColor: "#030705", anim: "pulse" },
  { name: "Reflexo Rápido", font: "Archivo Black", color: "#fde047", bg: "outline", bgColor: "#000000", anim: "zoomout" },
  { name: "Zero Erro", font: "Montserrat", color: "#4ade80", bg: "bar", bgColor: "#030705", anim: "fade" },
  { name: "Mira Certa", font: "Oswald", color: "#ffffff", bg: "glow", bgColor: "#22c55e", anim: "pop" },
  { name: "Final épico", font: "Anton", color: "#ffd166", bg: "gradient", bgColor: "#7f1d1d", anim: "zoomout" },
  { name: "Selo Capudo", font: "Permanent Marker", color: "#4ade80", bg: "outline", bgColor: "#000000", anim: "pop" },
  { name: "Wave Neon", font: "Righteous", color: "#22c55e", bg: "box", bgColor: "#07140e", anim: "pulse" },
  { name: "Curto e Grosso", font: "Bebas Neue", color: "#ffffff", bg: "highlight", bgColor: "#0f5132", anim: "slideup" },
  { name: "Puro Hype", font: "Luckiest Guy", color: "#f97316", bg: "outline", bgColor: "#000000", anim: "shake" },
  { name: "Calma na Partida", font: "Poppins", color: "#dcfce7", bg: "shadow", bgColor: "#000000", anim: "fade" },
  { name: "Resenha da Live", font: "Montserrat", color: "#ffd166", bg: "bar", bgColor: "#07140e", anim: "typewriter" },
  { name: "Corte Cirúrgico", font: "Archivo Black", color: "#ffffff", bg: "glow", bgColor: "#146c43", anim: "pop" },
  { name: "Modo Turbo", font: "Anton", color: "#4ade80", bg: "gradient", bgColor: "#030705", anim: "zoomout" }
];

const HOOK_PRESETS = CAP_PRESETS.map((p, i) => ({
  ...p,
  name: `Gancho ${i + 1} · ${p.name}`
}));

const VIRAL_TITLES = ['ESSA JOGADA NINGUÉM ESPERAVA! 😱🔥', 'OLHA O QUE ACONTECEU NESSE FINAL INSANO!', 'CLUTCH ABSURDO NO ÚLTIMO SEGUNDO!', 'COMO VIRAR O JOGO QUANDO TUDO PARECE PERDIDO', 'O MOMENTO MAIS LOUCO DA PARTIDA INTEIRA', 'REAÇÃO PURA! NÃO DEU NEM TEMPO DE PISCAR', 'ISSO AQUI DEVIA SER PROIBIDO NA RANKED!', 'A LIVE INTEIRA GRITOU NESSA HORA', 'UM ERRO E O ROUND ACABOU', 'ELE FEZ O IMPOSSÍVEL EM 3 SEGUNDOS', 'ESSE FOI O KILL QUE SALVOU O TIME', 'NÃO PISCA OU VOCÊ PERDE', 'A JOGADA QUE O CHAT PEDIU O DIA TODO', 'VIRADA NO ÚLTIMO SEGUNDO DO TIMER', 'HEADSHOT NO MOMENTO CERTO', 'ELE SUMIU E APARECEU NA KILL', 'ISSO É RANK IMORTAL NA PRÁTICA', 'O INIMIGO NÃO ENTENDEU NADA', 'CLUTCH 1V3 SEM DIREITO A ERRO', 'A CÂMERA TREMEU JUNTO COM O CHAT', 'JOGADA LIMPA, SEM SORTE', 'O ROUND QUE VIROU HIGHLIGHT', 'SEGURA ESSE PEEK AGRESSIVO', 'ELE LIA O INIMIGO ANTES DO TIRO', 'FINAL DE PARTIDA INSANO', 'QUANDO O ÁUDIO EXPLODE VOCÊ SABE', 'ESSE CORTE VAI PARAR O FYP', 'A REAÇÃO VALE MAIS QUE A KILL', 'NÃO ERA PRA TER DADO CERTO', 'E MESMO ASSIM DEU CERTO', 'O TIME INTEIRO DEPENDIA DISSO', 'UM FLASH E O SITE CAIU', 'ELE ENTROU SOZINHO E FECHOU', 'OLHA A MIRA NESSE SPRAY', 'TRANSFERÊNCIA PERFEITA DE MIRA', 'O SOM ENTREGOU E ELE PUNIU', 'ROTATION NO TIMING CERTO', 'ESSE É O CORTE DA THUMB', 'PAUSE E OLHA O MINIMAPA', 'A GRANADA MUDOU O ROUND', 'ECONOMY ROUND VIRANDO SHOW', 'ELE SALVOU A ARMA E O ROUND', '1 HP E AINDA FECHOU O CLUTCH', 'O CHAT ESCREVEU CLUTCH ANTES', 'ISSO AQUI É CONTEÚDO PURO', 'JOGADA DE CRIADOR, NÃO DE SORTE', 'O MELHOR SEGUNDO DESSA LIVE', 'VOCÊ IA SCROLLAR E TRAVOU', 'ASSISTE ATÉ O FINAL DESSE CORTE', 'O INIMIGO ACHAVA QUE TINHA GANHO'];

const VIRAL_HASHTAGS = ['#clutch #highlight #fy #fyp #viral', '#shorts #reels #gaming #live #clutch', '#fps #ranked #ace #proplayer #viral', '#jogada #insana #clipfactory #gamer #fyp', '#battleroyale #clutch #highlights #fy #shorts', '#esports #vod #moment #killfeed #viral', '#tiktokgaming #reelsbr #shortsbr #fy #clutch', '#1v3 #clutch #fps #ranked #fyp', '#headshot #aim #spray #highlight #viral', '#live #streamer #reacao #clutch #fy', '#valorant #cs #warzone #freefire #highlight', '#gameplay #tryhard #ranked #clip #fyp', '#naoera #pra #dar #certo #viral', '#ultimosegundo #timer #clutch #fy #shorts', '#peek #angle #info #round #highlight', '#audio #no #talo #acao #viral', '#time #carregado #mvp #clutch #fyp', '#sem #sorte #so #leitura #ranked', '#corte #cirurgico #vod #live #fy', '#reacao #camera #kill #insana #viral', '#fyp #fy #parati #viral #gaming', '#kwai #tiktok #reels #shorts #clutch', '#proplayer #radiant #imortal #global #highlight', '#util #flash #smoke #exec #round', '#economy #force #hero #round #clutch', '#1hp #sobreviveu #fechou #fy #viral', '#prefire #sound #cue #fps #highlight', '#spraytransfer #onetap #aim #insano #fyp', '#chat #gritou #live #momento #viral', '#melhor #segundo #da #live #clutch', '#nao #pisca #perde #o #corte', '#thumb #pronta #highlight #fy #shorts', '#ranked #grind #vod #review #clutch', '#criador #de #conteudo #cortes #viral', '#wavecombat #clipfactory #cortes #fy #live', '#momento #do #vod #nao #pula', '#inimigo #nao #entendeu #nada #clutch', '#plano #b #virou #plano #a', '#site #exec #entry #trade #highlight', '#silent #clutch #ate #o #grito', '#killfeed #nao #parava #ace #fy', '#arma #pior #round #melhor #clutch', '#crosshair #placement #fps #pro #viral', '#rotation #timing #info #round #fyp', '#granada #mudou #o #round #highlight', '#camera #tremendo #chat #louco #live', '#isso #segura #retencao #fy #viral', '#frame #da #kill #pausa #aqui', '#nao #foi #hack #foi #leitura', '#corte #curto #impacto #longo #fyp'];

const EXTRA_HOOK_LINES = ['REMATCH DEPOIS DESSA', 'HIGHLIGHT QUE PARECE EDITADO', 'MAS FOI AO VIVO', 'A MÃO NÃO TREMEU', 'ESSE É O MOMENTO DO VOD', 'CORTE CIRÚRGICO DO ROUND', 'ÁUDIO NO TALO, AÇÃO NO TALO', 'O PEEK MAIS SECO DA PARTIDA', 'KILL FEED NÃO PARAVA', 'ELE CARREGOU O TIME AQUI', 'QUANDO O PLANO B VIRA O PLANO A', 'NÃO TINHA UTIL E MESMO ASSIM ENTROU', 'O CROSSHAIR NÃO SAIU DA CABEÇA', 'ESSE FOI O ROUND DA PARTIDA', 'CLUTCH COM A ARMA PIOR DO TIME', 'A LIVE QUEBROU NESSE SEGUNDO', 'OLHA A LINHA QUE ELE SEGUROU', 'INFO, PEEK, KILL. SIMPLES', 'O INIMIGO ABRIU E SE ARREPENDEU', 'MOMENTO QUE SEPARA O CASUAL DO TRYHARD', 'ESSE CORTE NASCEU PRA VIRALIZAR', 'SEM CORTE SECO VOCÊ PERDIA ISSO', 'A REAÇÃO DA CAM DEPOIS DA KILL', 'ELE OUVIU O PASSO E JÁ SABIA', 'PRE-FIRE NO CANTO CERTO', 'O TIMER ZEROU E O CLUTCH FICOU', 'UM TIRO. UM ROUND. UM CORTE.', 'ISSO AQUI É O MOTIVO DO FOLLOW', 'A JOGADA QUE O VOD INTEIRO PROCURA', 'NÃO FOI HACK. FOI LEITURA.', 'O MELHOR ÂNGULO DESSA LIVE', 'QUANDO O SOM SOBE, O CORTE COMEÇA', 'ELE NÃO RECARREGOU E FECHOU', 'SPRAY TRANSFER DE RESPEITO', 'O INIMIGO TINHA VANTAGEM E PERDEU', 'CLUTCH SILENCIOSO ATÉ O GRITO', 'ESSE É O SEGUNDO DO HIGHLIGHT', 'PAUSE NO FRAME DA KILL', 'O CHAT FICOU MUDO E DEPOIS GRITOU', 'JOGADA DE QUEM ASSISTE VOD', 'O ROUND ESTAVA PERDIDO ATÉ AQUI', 'ELE VIROU O SITE SEM FAZER BARULHO', 'INFO PERFEITA, EXECUÇÃO MELHOR', 'O MOMENTO EM QUE A PARTIDA MUDA', 'NÃO ERA O FAVORITO E CARREGOU', 'ESSE CORTE TEM COMEÇO, MEIO E GRITO', 'OLHA QUEM ESTAVA SEGURANDO O ÂNGULO', 'A CÂMERA ENTREGA A EMOÇÃO', 'KILL LIMPA NO MEIO DO CAOS', 'QUANDO TUDO APONTA PRA DERROTA'];

const CAPTION_LINES = ['ESSA JOGADA NINGUÉM ESPERAVA! 😱🔥', 'OLHA O QUE ACONTECEU NESSE FINAL INSANO!', 'CLUTCH ABSURDO NO ÚLTIMO SEGUNDO!', 'COMO VIRAR O JOGO QUANDO TUDO PARECE PERDIDO', 'O MOMENTO MAIS LOUCO DA PARTIDA INTEIRA', 'REAÇÃO PURA! NÃO DEU NEM TEMPO DE PISCAR', 'ISSO AQUI DEVIA SER PROIBIDO NA RANKED!', 'A LIVE INTEIRA GRITOU NESSA HORA', 'UM ERRO E O ROUND ACABOU', 'ELE FEZ O IMPOSSÍVEL EM 3 SEGUNDOS', 'ESSE FOI O KILL QUE SALVOU O TIME', 'NÃO PISCA OU VOCÊ PERDE', 'A JOGADA QUE O CHAT PEDIU O DIA TODO', 'VIRADA NO ÚLTIMO SEGUNDO DO TIMER', 'HEADSHOT NO MOMENTO CERTO', 'ELE SUMIU E APARECEU NA KILL', 'ISSO É RANK IMORTAL NA PRÁTICA', 'O INIMIGO NÃO ENTENDEU NADA', 'CLUTCH 1V3 SEM DIREITO A ERRO', 'A CÂMERA TREMEU JUNTO COM O CHAT', 'JOGADA LIMPA, SEM SORTE', 'O ROUND QUE VIROU HIGHLIGHT', 'SEGURA ESSE PEEK AGRESSIVO', 'ELE LIA O INIMIGO ANTES DO TIRO', 'FINAL DE PARTIDA INSANO', 'QUANDO O ÁUDIO EXPLODE VOCÊ SABE', 'ESSE CORTE VAI PARAR O FYP', 'A REAÇÃO VALE MAIS QUE A KILL', 'NÃO ERA PRA TER DADO CERTO', 'E MESMO ASSIM DEU CERTO', 'O TIME INTEIRO DEPENDIA DISSO', 'UM FLASH E O SITE CAIU', 'ELE ENTROU SOZINHO E FECHOU', 'OLHA A MIRA NESSE SPRAY', 'TRANSFERÊNCIA PERFEITA DE MIRA', 'O SOM ENTREGOU E ELE PUNIU', 'ROTATION NO TIMING CERTO', 'ESSE É O CORTE DA THUMB', 'PAUSE E OLHA O MINIMAPA', 'A GRANADA MUDOU O ROUND', 'ECONOMY ROUND VIRANDO SHOW', 'ELE SALVOU A ARMA E O ROUND', '1 HP E AINDA FECHOU O CLUTCH', 'O CHAT ESCREVEU CLUTCH ANTES', 'ISSO AQUI É CONTEÚDO PURO', 'JOGADA DE CRIADOR, NÃO DE SORTE', 'O MELHOR SEGUNDO DESSA LIVE', 'VOCÊ IA SCROLLAR E TRAVOU', 'ASSISTE ATÉ O FINAL DESSE CORTE', 'O INIMIGO ACHAVA QUE TINHA GANHO', 'REMATCH DEPOIS DESSA', 'HIGHLIGHT QUE PARECE EDITADO', 'MAS FOI AO VIVO', 'A MÃO NÃO TREMEU', 'ESSE É O MOMENTO DO VOD', 'CORTE CIRÚRGICO DO ROUND', 'ÁUDIO NO TALO, AÇÃO NO TALO', 'O PEEK MAIS SECO DA PARTIDA', 'KILL FEED NÃO PARAVA', 'ELE CARREGOU O TIME AQUI', 'QUANDO O PLANO B VIRA O PLANO A', 'NÃO TINHA UTIL E MESMO ASSIM ENTROU', 'O CROSSHAIR NÃO SAIU DA CABEÇA', 'ESSE FOI O ROUND DA PARTIDA', 'CLUTCH COM A ARMA PIOR DO TIME', 'A LIVE QUEBROU NESSE SEGUNDO', 'OLHA A LINHA QUE ELE SEGUROU', 'INFO, PEEK, KILL. SIMPLES', 'O INIMIGO ABRIU E SE ARREPENDEU', 'MOMENTO QUE SEPARA O CASUAL DO TRYHARD', 'ESSE CORTE NASCEU PRA VIRALIZAR', 'SEM CORTE SECO VOCÊ PERDIA ISSO', 'A REAÇÃO DA CAM DEPOIS DA KILL', 'ELE OUVIU O PASSO E JÁ SABIA', 'PRE-FIRE NO CANTO CERTO', 'O TIMER ZEROU E O CLUTCH FICOU', 'UM TIRO. UM ROUND. UM CORTE.', 'ISSO AQUI É O MOTIVO DO FOLLOW', 'A JOGADA QUE O VOD INTEIRO PROCURA', 'NÃO FOI HACK. FOI LEITURA.', 'O MELHOR ÂNGULO DESSA LIVE', 'QUANDO O SOM SOBE, O CORTE COMEÇA', 'ELE NÃO RECARREGOU E FECHOU', 'SPRAY TRANSFER DE RESPEITO', 'O INIMIGO TINHA VANTAGEM E PERDEU', 'CLUTCH SILENCIOSO ATÉ O GRITO', 'ESSE É O SEGUNDO DO HIGHLIGHT', 'PAUSE NO FRAME DA KILL', 'O CHAT FICOU MUDO E DEPOIS GRITOU', 'JOGADA DE QUEM ASSISTE VOD', 'O ROUND ESTAVA PERDIDO ATÉ AQUI', 'ELE VIROU O SITE SEM FAZER BARULHO', 'INFO PERFEITA, EXECUÇÃO MELHOR', 'O MOMENTO EM QUE A PARTIDA MUDA', 'NÃO ERA O FAVORITO E CARREGOU', 'ESSE CORTE TEM COMEÇO, MEIO E GRITO', 'OLHA QUEM ESTAVA SEGURANDO O ÂNGULO', 'A CÂMERA ENTREGA A EMOÇÃO', 'KILL LIMPA NO MEIO DO CAOS', 'QUANDO TUDO APONTA PRA DERROTA'];

const ALL_HOOK_IDEAS = [...VIRAL_TITLES, ...EXTRA_HOOK_LINES];

function pickRandomHookIdea() {
  return ALL_HOOK_IDEAS[Math.floor(Math.random() * ALL_HOOK_IDEAS.length)];
}

function pickRandomHashtags() {
  return VIRAL_HASHTAGS[Math.floor(Math.random() * VIRAL_HASHTAGS.length)];
}
