# HARDMAG — identidade

**Posicionamento:** notícias de techno, house e cultura club, em inglês, todo dia. Sem hype, sem enrolação.
**Tagline:** *Techno. House. No filler.*

## Marca (v3, 18/11/2026)
Foto primeiro, cara tech/editorial, monocromático: quem dá a cor é a foto.
- **Selo HARDMAG:** bloco branco sólido com `HARDMAG` em Geist Black e, embaixo, o **número de catálogo** (`HM.0001`, `HM.0002`…) e a editoria. Fica no canto superior esquerdo de todo post, sempre igual. É a marca.
- **Número de catálogo:** cada matéria publicada ganha o próximo número, como disco de gravadora. Aparece no post e no site.
- **Marcas de corte** nos quatro cantos e **medidor** (12 quadradinhos) no centro do rodapé. O medidor é o progresso do carrossel: enche a cada slide e fica cheio no último. Em imagem única aparece cheio.
- **Foto de perfil:** selo com `HM` grande → `brand/kit/profile-picture.png`.

## Cores
| Nome | Hex | Uso |
|---|---|---|
| Black | `#0B0B0C` | fundo, degradê sobre a foto |
| White | `#F4F4F2` | texto, selo, fios |
| Grey | `#8D8F94` | metadados no site |

## Tipografia (Google Fonts, licença OFL)
- **Manchete:** Geist 900, CAIXA ALTA, tracking apertado. O nome principal da notícia em **Geist 300 itálico**.
- **Texto:** Geist 400 (lead em 600).
- **Rótulos, datas, catálogo:** Geist Mono 500, caixa alta.

## A mesma gramática em todo slide
Todo slide, de qualquer formato (notícia, spotlight, enquete, guia), tem as mesmas quatro posições:
- **Topo esquerdo:** o selo, com o número de catálogo e a secção (`News`, `Feature`, `Debate`, `This week`, `Tonight`).
- **Topo direito:** a data e a posição no carrossel (`2 / 5`). Sobre foto, vai numa plaquinha preta para ler sempre.
- **Rodapé:** `@hardmag.news` à esquerda, o medidor no centro, a próxima ação à direita (`Swipe →`, e no último slide `Full story → hardmag.pt`).
- **Conteúdo:** começa sempre na mesma altura nos slides de texto, sobre a mesma grade fina.

## Acabamento das fotos (`src/photo.ts`)
Toda foto passa pela mesma receita, por isso fotos de fontes diferentes parecem da mesma revista:
- Foto grande em retrato ocupa a capa toda. Foto pequena ou deitada mantém o próprio formato no topo e continua para baixo num espelho desfocado e escuro dela mesma (nunca é esticada 2–3×, nunca fica faixa preta morta).
- Foto muito escura ganha um pouco de luz nas sombras. Pouco: foto de club tem de parecer noite.
- Contraste leve, cor natural e um **grão fino** de filme. O grão esconde a suavidade do upscale e os blocos de JPEG.
- O degradê por trás do texto é medido pela própria foto: foto clara recebe mais, foto escura menos.
- O acabamento fica gravado no ficheiro, por isso a capa em vídeo sai igual à imagem.

## Formatos de post (gerados automaticamente)
1. **Capa** (1080×1350): foto em tela cheia, selo, data, editoria, manchete.
2. **A notícia** (slide 2): não repete a manchete. A primeira frase é a notícia inteira, em letra grande (o Instagram muitas vezes reabre o carrossel neste slide); depois um fio curto e 1–2 parágrafos.
3. **Pontos** (slides 3+): um facto novo por slide, número, título curto, 1–2 frases.
4. **Sem foto boa?** Capa tipográfica sobre grade fina.

## Texto: um formato só (`src/write.ts`)
- **Manchete:** até 8 palavras, quem + verbo no presente + o quê.
- **Slide 2:** até 70 palavras; a primeira frase (até 24 palavras) faz sentido sozinha.
- **Pontos:** até 30 palavras cada, nunca repetem a manchete nem o slide 2.
- **Legenda:** gancho (1 linha) + 1–2 frases, até 60 palavras. Não reconta os slides.
- **Opinião:** uma frase, sempre com o mesmo rótulo: `Our take:`. Nunca "Translation:" nem "Take:".
- **Rodapé da legenda, sempre nesta ordem:** `Full story → hardmag.pt (link in bio)`, fonte e crédito da foto, hashtags.
- **Enquete:** contexto (até 35 palavras) + uma frase por lado ("The case for…") + opções. Sem opinião nossa.
- Nada é dito duas vezes entre manchete, slides e legenda. Os tamanhos são contados pelo código; texto que passa volta para reescrever.
4. **Statement** (lançamento, anúncios): fundo preto ou branco, só tipografia → `brand/kit/launch-*.jpg`.
5. **Site** `hardmag.pt`: mesmo visual, cada post vira matéria em `hardmag.pt/news/<slug>/`.

## Perfil (copiar no Instagram)
- **@:** `hardmag.news` (alternativas livres em 16/11/2026: `hardmag_`, `thehardmag`. `@hardmag` já tem dono)
- **Nome:** `HARDMAG | Techno & House News` (o campo nome entra na busca do Instagram)
- **Bio:**
  ```
  Techno & house news, daily.
  Releases · Lineups · Clubs · Scenes
  Full stories ↓ hardmag.pt
  ```
- **Link na bio:** `https://hardmag.pt`
- **Categoria:** Media/News Company
- **Primeiros 3 posts (grid de lançamento):** `brand/kit/launch-1.jpg`, `launch-2.jpg`, `launch-3.jpg`. Publique na ordem 3 → 2 → 1 para o grid ler 1-2-3 da esquerda para a direita.
