const yearEl = document.getElementById('year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    let pdfWorkerConfigured = false;

    function configurarPdfWorker() {
      if (!pdfWorkerConfigured && typeof pdfjsLib !== 'undefined') {
        pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
        pdfWorkerConfigured = true;
      }
    }

    async function asegurarPdfJs(timeoutMs = 6000) {
      configurarPdfWorker();
      if (typeof pdfjsLib !== 'undefined') return pdfjsLib;

      const inicio = Date.now();
      while (typeof pdfjsLib === 'undefined' && Date.now() - inicio < timeoutMs) {
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      configurarPdfWorker();
      return typeof pdfjsLib !== 'undefined' ? pdfjsLib : null;
    }

    configurarPdfWorker();

    const SUPABASE_URL = 'https://xuiomosfnutsxrqjvszy.supabase.co';
    const SUPABASE_ANON_KEY = 'sb_publishable_GOx8Ejp0p50ZZJGL0CqO9w_nllW8cbk';
    
    let supabaseClient = null;
    if (typeof supabase !== 'undefined') {
      supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }

    /* =====================================================================
       CACHÉ INSTANTÁNEO EN LOCALSTORAGE (PATRÓN STALE-WHILE-REVALIDATE)
       ===================================================================== */
    const CACHE_PREFIX = 'cartapecora_v3_swr_';
    const CACHE_KEYS = {
      preview: `${CACHE_PREFIX}preview`,
      libros: `${CACHE_PREFIX}libros`,
      autores: `${CACHE_PREFIX}autores`,
      talleres: `${CACHE_PREFIX}talleres_raw`,
      edicion: `${CACHE_PREFIX}edicion`,
      edicionContenido: `${CACHE_PREFIX}edicion_contenido`
    };
    const cacheSignatures = {};
    const preloadedImages = new Set();

    function leerCacheLocal(clave) {
      try {
        const raw = window.localStorage.getItem(clave);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.data)) return null;
        cacheSignatures[clave] = JSON.stringify(parsed.data);
        return parsed.data;
      } catch (_) {
        return null;
      }
    }

    function guardarCacheLocal(clave, data) {
      try {
        const firma = JSON.stringify(data);
        const cambio = cacheSignatures[clave] !== firma;
        cacheSignatures[clave] = firma;
        window.localStorage.setItem(clave, JSON.stringify({
          ts: Date.now(),
          data
        }));
        return cambio;
      } catch (_) {
        return true;
      }
    }

    function precargarImagenPrioritaria(url) {
      if (!url || url.startsWith('data:') || preloadedImages.has(url)) return;
      preloadedImages.add(url);
      const img = new Image();
      if ('fetchPriority' in img) img.fetchPriority = 'high';
      img.decoding = 'async';
      img.src = url;
    }

    function copiarEnlaceActual(boton) {
      const urlCompartible = window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(urlCompartible).then(() => {
          const textoOriginal = boton.textContent;
          boton.textContent = 'Enlace copiado';
          boton.classList.add('is-copied');
          setTimeout(() => {
            boton.textContent = textoOriginal;
            boton.classList.remove('is-copied');
          }, 2200);
        }).catch(() => {});
      }
    }

    let currentTallerIndex = 0;
    let studioSlideIdx = 0;
    let studioAutoTimer = null;
    let talleresAutoTimer = null;
    let totalTalleresSlides = 0;
    let librosData = [];
    let autoresData = [];
    let talleresData = [];
    let edicionData = [];
    let pendingDeepLink = { seccion: null, id: null };

    /* Variables de estado para Sala de Lectura */
    let salaLibrosLegibles = [];
    let salaLibroActual = null;
    let pdfDocInstance = null;
    let pdfCurrentPage = 1;
    let pdfTotalPages = 0;
    let pdfUserScale = 1.0;
    let pdfIsRendering = false;
    let pdfPagePending = null;

    /* Variables de estado para Sección Preview (Primeras Páginas) */
    let previewItems = [];
    let previewActiveIdx = 0;
    let previewPdfDoc = null;
    let previewCurrentPage = 1;
    let previewTotalPages = 0;
    let previewUserScale = 1.0;
    let previewIsRendering = false;
    let previewPagePending = null;
    let previewPhotoIdx = 0;
    let previewBookIdx = 0;
    let previewPhotoTimer = null;
    let magPreviewIdx = 0;
    let previewBookTimer = null;
    let magPreviewTimer = null;
    let magSalaGroupIdx = 0;
    let magSalaTimer = null;
    let magBooksPageIdx = 0;
    let magBooksTimer = null;
    let previewPintadoEnPortada = false;
    let librosPintadosEnPortada = false;
    let autoresPintadosEnPortada = false;
    let talleresPintadosEnPortada = false;
    let salaPortadasPintadas = false;

    function irAInicio() {
      document.body.classList.add('is-home');
      document.querySelectorAll('.page-view').forEach(view => view.classList.remove('active-view'));
      document.getElementById('view-home').classList.add('active-view');
      document.querySelectorAll('.nav-link').forEach(btn => btn.classList.remove('active'));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function irASeccion(seccion) {
      document.body.classList.remove('is-home');
      document.querySelectorAll('.page-view').forEach(view => view.classList.remove('active-view'));
      document.querySelectorAll('.nav-link').forEach(btn => btn.classList.remove('active'));

      if (seccion === 'obras') {
        document.getElementById('view-obras').classList.add('active-view');
        document.getElementById('btn-obras').classList.add('active');
        renderGridObras(librosData);
      } else if (seccion === 'sala') {
        document.getElementById('view-sala').classList.add('active-view');
        document.getElementById('btn-sala').classList.add('active');
        inicializarSalaDeLectura();
      } else if (seccion === 'autores') {
        document.getElementById('view-autores').classList.add('active-view');
        document.getElementById('btn-autores').classList.add('active');
        renderGridAutores(autoresData);
      } else if (seccion === 'preview') {
        document.getElementById('view-preview').classList.add('active-view');
        document.getElementById('btn-preview').classList.add('active');
        renderPreviewTabs();
        seleccionarPreviewItem(previewActiveIdx);
      } else if (seccion === 'talleres') {
        document.getElementById('view-talleres').classList.add('active-view');
        document.getElementById('btn-talleres').classList.add('active');
      } else if (seccion === 'edicion') {
        document.getElementById('view-edicion').classList.add('active-view');
        document.getElementById('btn-edicion').classList.add('active');
        renderGridEdicion(edicionData);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function abrirContacto() {
      document.getElementById('modal-contacto').classList.add('active');
    }

    function cerrarContacto() {
      document.getElementById('modal-contacto').classList.remove('active');
    }

    function cerrarContactoEnFondo(event) {
      if (event.target.id === 'modal-contacto') cerrarContacto();
    }

    function toggleTextoInSitu(idElemento, prefix, textoCodificado, limitePalabras = 28) {
      const textoElemento = document.getElementById(`${prefix}-text-${idElemento}`);
      const botonElemento = document.getElementById(`${prefix}-btn-${idElemento}`);
      const textoCompleto = decodeURIComponent(textoCodificado);

      if (botonElemento.dataset.expanded === "false") {
        textoElemento.textContent = textoCompleto;
        botonElemento.textContent = " (Mostrar menos)";
        botonElemento.dataset.expanded = "true";
      } else {
        const palabras = textoCompleto.trim().split(/\s+/);
        textoElemento.textContent = palabras.slice(0, limitePalabras).join(' ') + '...';
        botonElemento.textContent = " (Seguir leyendo...)";
        botonElemento.dataset.expanded = "false";
      }
    }

    async function solicitarEjercicio(id) {
      const inputEmail = document.getElementById(`email-input-${id}`);
      const emailVal = inputEmail ? inputEmail.value.trim() : '';

      if (emailVal && supabaseClient) {
        await supabaseClient.from('leads_talleres').insert([{ email: emailVal, taller_id: id }]);
      }

      const archivo = String(id) === '2' ? 'protocolo_adultos_10min.pdf' : 'protocolo_jovenes_10min.pdf';
      const urlEjercicio = `${SUPABASE_URL}/storage/v1/object/public/TALLERES/${archivo}`;
      downloadPDF(urlEjercicio, archivo);
    }

    function downloadPDF(url, filename) {
      if (!url || url === '#') return;
      if (url.includes('doi.org') || (!url.includes('supabase.co') && url.startsWith('http'))) {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      fetch(url)
        .then(response => {
          if (!response.ok) throw new Error('Error en la descarga');
          return response.blob();
        })
        .then(blob => {
          const blobUrl = window.URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = filename || 'documento-cartapecora.pdf';
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.URL.revokeObjectURL(blobUrl);
        })
        .catch(() => {
          window.open(url, '_blank');
        });
    }

    function obtenerUrlPDF(item) {
      let rawPdf = (item.url_pdf || item.pdf_url || item.archivo || '').trim();
      if (rawPdf) {
        if (rawPdf.startsWith('http://') || rawPdf.startsWith('https://')) return rawPdf;
        const cleanFile = decodeURIComponent(rawPdf).replace(/^\//, '');
        return `${SUPABASE_URL}/storage/v1/object/public/PDFS/${encodeURIComponent(cleanFile)}`;
      }
      return '#';
    }

    function esPDFLegibleEnSala(libro) {
      const url = obtenerUrlPDF(libro);
      if (!url || url === '#') return false;
      if (url.includes('doi.org')) return false;
      return url.includes('supabase.co') || url.toLowerCase().endsWith('.pdf');
    }

    function obtenerUrlPortada(libro) {
      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="220" height="330" viewBox="0 0 220 330"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;
      let rawPortada = (libro.url_portada || libro.cover_url || libro.imagen || libro.portada || '').trim();
      if (rawPortada) {
        if (rawPortada.startsWith('http://') || rawPortada.startsWith('https://')) return rawPortada;
        const cleanFile = decodeURIComponent(rawPortada).replace(/^\//, '');
        return `${SUPABASE_URL}/storage/v1/object/public/PORTADAS/${encodeURIComponent(cleanFile)}`;
      }
      return fallbackSVG;
    }

    function obtenerUrlFotoAutor(autor) {
      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="150" height="150" viewBox="0 0 150 150"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;
      let rawFoto = (autor.foto_url || autor.imagen || autor.foto || '').trim();
      if (rawFoto) {
        if (rawFoto.startsWith('http://') || rawFoto.startsWith('https://')) return rawFoto;
        const cleanFile = decodeURIComponent(rawFoto).replace(/^\//, '');
        return `${SUPABASE_URL}/storage/v1/object/public/AUTORES/${encodeURIComponent(cleanFile)}`;
      }
      return fallbackSVG;
    }

    function obtenerUrlArchivoEdicion(nombreArchivo, svgFallback) {
      let raw = (nombreArchivo || '').trim();
      if (raw) {
        if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
        const cleanFile = decodeURIComponent(raw).replace(/^\//, '');
        return `${SUPABASE_URL}/storage/v1/object/public/EDICION/${encodeURIComponent(cleanFile)}`;
      }
      return svgFallback;
    }

    function obtenerUrlArchivoPreview(nombreArchivo, fallback = '') {
      let raw = (nombreArchivo || '').trim();
      if (!raw) return fallback;
      if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
      const cleanPath = decodeURIComponent(raw).replace(/^\//, '').split('/').map(seg => encodeURIComponent(seg)).join('/');
      return `${SUPABASE_URL}/storage/v1/object/public/PRIMERAS_PAGINAS/${cleanPath}`;
    }

    /* =====================================================================
       PORTADA MAGAZINE (RENDERIZADO DINÁMICO DESDE SUPABASE)
       ===================================================================== */
    function renderPortadaMagazine(bloque = 'all') {
      const fallbackCover = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="220" height="330" viewBox="0 0 220 330"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;

      /* 1. Bloque principal: carrusel automático de lanzamientos activos en Preview */
      if ((bloque === 'all' || bloque === 'preview') && previewItems && previewItems.length > 0) {
        previewPintadoEnPortada = true;
        precargarImagenPrioritaria(obtenerUrlArchivoPreview(previewItems[0].portada_url, ''));
        const pintarSlidePortada = (idx) => {
          magPreviewIdx = (idx + previewItems.length) % previewItems.length;
          const lead = previewItems[magPreviewIdx];
          const imgEl = document.getElementById('mag-feature-img');
          if (imgEl) {
            imgEl.src = obtenerUrlArchivoPreview(lead.portada_url, fallbackCover);
            imgEl.onerror = function() { this.onerror = null; this.src = fallbackCover; };
          }
          const titleEl = document.getElementById('mag-feature-title');
          const authorEl = document.getElementById('mag-feature-author');
          const excerptEl = document.getElementById('mag-feature-excerpt');
          const btnEl = document.getElementById('mag-feature-btn');

          if (titleEl) titleEl.textContent = lead.titulo || 'Próximo lanzamiento';
          if (authorEl) authorEl.textContent = lead.autor || '';
          if (btnEl) {
            btnEl.onclick = () => {
              previewActiveIdx = magPreviewIdx;
              irASeccion('preview');
            };
          }

          if (excerptEl) {
            const lineas = (lead.sinopsis || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !/^(ISBN|Editorial|Publicado|Idioma|Páginas|Formato|Edición)\s*:/i.test(l));
            const textoLimpio = lineas.join(' ').replace(/\bISBN\s*[:\-]?\s*[0-9Xx\-]{10,17}\b/gi, '').trim();
            const palabras = textoLimpio.split(/\s+/);
            excerptEl.textContent = palabras.length > 34 ? palabras.slice(0, 34).join(' ') + '...' : textoLimpio;
          }

          document.querySelectorAll('#mag-feature-dots .dot').forEach((d, i) => {
            d.classList.toggle('active', i === magPreviewIdx);
          });
        };

        const dotsWrap = document.getElementById('mag-feature-dots');
        if (dotsWrap) {
          dotsWrap.innerHTML = '';
          if (previewItems.length > 1) {
            previewItems.forEach((_, i) => {
              const dot = document.createElement('div');
              dot.className = `dot ${i === 0 ? 'active' : ''}`;
              dot.onclick = () => pintarSlidePortada(i);
              dotsWrap.appendChild(dot);
            });
          }
        }

        pintarSlidePortada(0);

        if (magPreviewTimer) clearInterval(magPreviewTimer);
        if (previewItems.length > 1) {
          magPreviewTimer = setInterval(() => pintarSlidePortada(magPreviewIdx + 1), 5500);
          const box = document.getElementById('mag-feature-box');
          if (box) {
            box.onmouseenter = () => clearInterval(magPreviewTimer);
            box.onmouseleave = () => {
              clearInterval(magPreviewTimer);
              magPreviewTimer = setInterval(() => pintarSlidePortada(magPreviewIdx + 1), 5500);
            };
          }
        }
      }

      /* 2. Lista lateral (En sala de lectura) + Franja de 4 portadas */
      if ((bloque === 'all' || bloque === 'libros') && librosData && librosData.length > 0) {
        librosPintadosEnPortada = true;
        const recentList = document.getElementById('mag-recent-list');
        if (recentList) {
          recentList.innerHTML = '';
          recentList.style.transform = 'translateY(0)';
          if (magSalaTimer) clearInterval(magSalaTimer);
          magSalaGroupIdx = 0;

          const tamGrupo = 4;
          const grupos = [];
          for (let i = 0; i < librosData.length; i += tamGrupo) {
            grupos.push(librosData.slice(i, i + tamGrupo));
          }

          grupos.forEach((grupo, gIdx) => {
            const pageEl = document.createElement('div');
            pageEl.className = 'mag-sidebar-group';

            grupo.forEach((libro, idx) => {
              const idLibro = libro.id || `mag-rec-${gIdx}-${idx}`;
              const row = document.createElement('div');
              row.className = 'mag-list-item';
              row.innerHTML = `
                <div>
                  <h4 class="mag-list-title">${libro.titulo || 'Sin título'}</h4>
                  <p class="mag-list-meta">${libro.autor || ''}${libro.ano ? ' • ' + libro.ano : ''}</p>
                </div>
                ${esPDFLegibleEnSala(libro)
                  ? `<button class="mag-inline-action" onclick="abrirEnSala('${idLibro}')">Leer</button>`
                  : `<button class="mag-inline-action" onclick="irASeccion('obras')">Ver</button>`}
              `;
              pageEl.appendChild(row);
            });

            recentList.appendChild(pageEl);
          });

          if (grupos.length > 1) {
            const avanzarGrupoSala = () => {
              magSalaGroupIdx = (magSalaGroupIdx + 1) % grupos.length;
              recentList.style.transform = `translateY(-${magSalaGroupIdx * 365}px)`;
            };

            magSalaTimer = setInterval(avanzarGrupoSala, 5000);
            const viewport = document.getElementById('mag-sidebar-viewport');
            if (viewport) {
              viewport.onmouseenter = () => clearInterval(magSalaTimer);
              viewport.onmouseleave = () => {
                clearInterval(magSalaTimer);
                magSalaTimer = setInterval(avanzarGrupoSala, 5000);
              };
            }
          }
        }

        const booksRow = document.getElementById('mag-books-row');
        if (booksRow) {
          booksRow.innerHTML = '';
          booksRow.style.transform = 'translateX(0)';
          if (magBooksTimer) clearInterval(magBooksTimer);
          magBooksPageIdx = 0;

          const tamPagina = 4;
          const paginasLibros = [];
          for (let i = 0; i < librosData.length; i += tamPagina) {
            paginasLibros.push(librosData.slice(i, i + tamPagina));
          }

          paginasLibros.forEach((pagina, pIdx) => {
            const pageEl = document.createElement('div');
            pageEl.className = 'mag-books-page';

            pagina.forEach((libro, idx) => {
              const idLibro = libro.id || `mag-grid-${pIdx}-${idx}`;
              const card = document.createElement('article');
              card.className = 'mag-book-card';
              card.onclick = () => esPDFLegibleEnSala(libro) ? abrirEnSala(idLibro) : irASeccion('obras');
              card.innerHTML = `
                <div class="mag-book-thumb">
                  <img src="${obtenerUrlPortada(libro)}" alt="${libro.titulo || ''}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackCover}'">
                </div>
                <h4>${libro.titulo || 'Sin título'}</h4>
                <span>${libro.autor || ''}${libro.genero ? ' • ' + libro.genero : ''}</span>
              `;
              pageEl.appendChild(card);
            });

            booksRow.appendChild(pageEl);
          });

          if (paginasLibros.length > 1) {
            const avanzarLibrosPortada = () => {
              magBooksPageIdx = (magBooksPageIdx + 1) % paginasLibros.length;
              booksRow.style.transform = `translateX(-${magBooksPageIdx * 100}%)`;
            };

            magBooksTimer = setInterval(avanzarLibrosPortada, 6000);
            const viewport = document.getElementById('mag-books-viewport');
            if (viewport) {
              viewport.onmouseenter = () => clearInterval(magBooksTimer);
              viewport.onmouseleave = () => {
                clearInterval(magBooksTimer);
                magBooksTimer = setInterval(avanzarLibrosPortada, 6000);
              };
            }
          }
        }
      }    

      /* 3. Voces del archivo (3 autores destacados) */
      if ((bloque === 'all' || bloque === 'autores') && autoresData && autoresData.length > 0) {
        autoresPintadosEnPortada = true;
        const authorsStack = document.getElementById('mag-authors-stack');
        const fallbackAvatar = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;
        if (authorsStack) {
          authorsStack.innerHTML = '';
          autoresData.slice(0, 3).forEach(autor => {
            const bio = (autor.biodata || autor.biografia || '').trim();
            const palabras = bio.split(/\s+/);
            const extracto = palabras.length > 20 ? palabras.slice(0, 20).join(' ') + '...' : bio;
            const row = document.createElement('div');
            row.className = 'mag-author-row';
            row.innerHTML = `
              <img class="mag-author-pic" src="${obtenerUrlFotoAutor(autor)}" alt="${autor.nombre || ''}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackAvatar}'">
              <div class="mag-author-text">
                <h4>${autor.nombre || ''}</h4>
                <p>${extracto}</p>
              </div>
            `;
            authorsStack.appendChild(row);
          });
        }
      }

      /* 4. Taller destacado */
      if ((bloque === 'all' || bloque === 'talleres') && talleresData && talleresData.length > 0) {
        talleresPintadosEnPortada = true;
        const tallerSlot = document.getElementById('mag-taller-slot');
        const taller = talleresData[0];
        if (tallerSlot && taller) {
          tallerSlot.innerHTML = `
            <article class="mag-taller-card">
              <img class="mag-taller-img" src="${obtenerUrlFotoTaller(taller)}" alt="${taller.titulo || ''}" loading="lazy">
              <div class="mag-taller-body">
                <h4>${taller.titulo || ''}</h4>
                <p>${taller.subtitulo || ''}</p>
                <button class="btn" style="padding: 9px 18px; font-size: 0.78rem; margin-top: 4px;" onclick="irASeccion('talleres')">Revisar programa</button>
              </div>
            </article>
          `;
        }
      }
    }

    /* =====================================================================
       LÓGICA DE SECCIÓN PREVIEW (PRIMERAS PÁGINAS)
       ===================================================================== */
    function renderPreviewTabs() {
      const tabsWrap = document.getElementById('preview-tabs-list');
      if (!tabsWrap) return;
      tabsWrap.innerHTML = '';

      previewItems.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.className = `preview-tab-btn ${idx === previewActiveIdx ? 'active' : ''}`;
        btn.textContent = item.autor || `Autor ${idx + 1}`;
        btn.title = item.titulo ? `${item.autor} — ${item.titulo}` : (item.autor || '');
        btn.onclick = () => {
          seleccionarPreviewItem(idx);
          btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        };
        tabsWrap.appendChild(btn);
      });
    }

    function renderizarSinopsisYDatosPreview(textoRaw) {
      const pillsWrap = document.getElementById('preview-meta-pills');
      const sinopsisEl = document.getElementById('preview-sinopsis');
      if (!pillsWrap || !sinopsisEl) return;

      pillsWrap.innerHTML = '';
      const lineas = textoRaw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const cuerpo = [];

      lineas.forEach(linea => {
        const matchMeta = linea.match(/^(ISBN|Editorial|Publicado|Idioma|Páginas|Formato|Edición)\s*:?\s*(.+)$/i);
        if (matchMeta && linea.length < 85) {
          const pill = document.createElement('span');
          pill.className = 'preview-meta-pill';
          pill.innerHTML = `<strong>${matchMeta[1]}:</strong> ${matchMeta[2].trim()}`;
          pillsWrap.appendChild(pill);
        } else {
          cuerpo.push(linea);
        }
      });

      pillsWrap.style.display = pillsWrap.children.length > 0 ? 'flex' : 'none';
      sinopsisEl.textContent = cuerpo.join('\n\n');
    }

    function asegurarBotonCopiarPreview() {
      const actionsWrap = document.querySelector('.preview-hero-actions');
      if (!actionsWrap || document.getElementById('preview-copy-link-btn')) return;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.id = 'preview-copy-link-btn';
      copyBtn.className = 'btn-lux-outline';
      copyBtn.textContent = 'Copiar enlace';
      copyBtn.onclick = () => copiarEnlaceActual(copyBtn);
      actionsWrap.appendChild(copyBtn);
    }

    function seleccionarPreviewItem(idx) {
      if (!previewItems || previewItems.length === 0) return;
      previewActiveIdx = (idx + previewItems.length) % previewItems.length;

      document.querySelectorAll('.preview-tab-btn').forEach((btn, i) => {
        btn.classList.toggle('active', i === previewActiveIdx);
      });

      const item = previewItems[previewActiveIdx];

      /* Sincronizar URL compartible si la vista Preview está activa */
      if (document.getElementById('view-preview').classList.contains('active-view') && item.id) {
        try {
          history.replaceState(null, '', `${window.location.pathname}?seccion=preview&id=${encodeURIComponent(item.id)}`);
        } catch (_) {}
      }
      asegurarBotonCopiarPreview();

      const fallbackCover = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="270" height="405" viewBox="0 0 270 405"><rect width="100%" height="100%" fill="%23212717"/><text x="50%" y="50%" fill="%23CC9A48" font-family="Georgia,serif" font-size="16" text-anchor="middle">Primeras Páginas</text></svg>`;

      document.getElementById('preview-title').textContent = item.titulo || 'Próximo lanzamiento';
      document.getElementById('preview-author').textContent = item.autor || '';
      renderizarSinopsisYDatosPreview(item.sinopsis || '');

      const coverImg = document.getElementById('preview-cover-img');
      coverImg.src = obtenerUrlArchivoPreview(item.portada_url, fallbackCover);
      coverImg.onerror = function() {
        this.onerror = null;
        this.src = fallbackCover;
      };

      const buyBtn = document.getElementById('preview-buy-btn');
      if (item.enlace_compra && item.enlace_compra.trim() !== '') {
        buyBtn.href = item.enlace_compra.trim();
        buyBtn.onclick = null;
      } else {
        buyBtn.href = '#';
        buyBtn.onclick = (e) => {
          e.preventDefault();
          abrirContacto();
        };
      }

      /* 1. Cargar PDF de primeras páginas */
      cargarPdfPreview(obtenerUrlArchivoPreview(item.pdf_muestra_url, ''));

      /* 2. Cargar galería fotográfica automática */
      const fotosRaw = (item.fotos_galeria || '').split(',').map(s => s.trim()).filter(Boolean);
      renderPreviewFotos(fotosRaw);

      /* 3. Cargar otros libros del autor (cruce automático con librosData + extras) */
      const librosDelAutor = (librosData || []).filter(l =>
        (l.autor || '').toLowerCase().trim() === (item.autor || '').toLowerCase().trim() &&
        (l.titulo || '').toLowerCase().trim() !== (item.titulo || '').toLowerCase().trim()
      ).map(l => ({
        titulo: l.titulo || '',
        portada: obtenerUrlPortada(l)
      }));

      const extrasRaw = (item.otros_libros || '').split(',').map(s => s.trim()).filter(Boolean);
      extrasRaw.forEach(archivo => {
        librosDelAutor.push({
          titulo: '',
          portada: obtenerUrlArchivoPreview(archivo, '')
        });
      });
      renderPreviewOtrosLibros(librosDelAutor);

      /* 4. Formatear entrevista breve */
      renderPreviewEntrevista(item.autor || '', item.entrevista || '');
    }

    async function cargarPdfPreview(urlPdf) {
      const canvas = document.getElementById('preview-pdf-canvas');
      const statusMsg = document.getElementById('preview-status-msg');
      canvas.style.display = 'none';
      statusMsg.style.display = 'block';

      previewCurrentPage = 1;
      previewUserScale = 1.0;
      document.getElementById('preview-page-num').textContent = '1';
      document.getElementById('preview-page-total').textContent = '…';
      document.getElementById('prev-demo-btn').disabled = true;
      document.getElementById('next-demo-btn').disabled = true;

      if (!urlPdf) {
        statusMsg.textContent = 'Sube el archivo PDF recortado a la columna pdf_muestra_url en Supabase para activar aquí la lectura de cortesía.';
        document.getElementById('preview-page-total').textContent = '0';
        return;
      }

      statusMsg.textContent = 'Cargando primeras páginas...';

      const pdfjs = await asegurarPdfJs();
      if (!pdfjs) {
        statusMsg.textContent = 'No se pudo iniciar el visor de muestra en este momento.';
        return;
      }

      try {
        const loadingTask = pdfjs.getDocument(urlPdf);
        previewPdfDoc = await loadingTask.promise;
        previewTotalPages = previewPdfDoc.numPages;
        document.getElementById('preview-page-total').textContent = previewTotalPages;

        statusMsg.style.display = 'none';
        canvas.style.display = 'block';
        renderizarPaginaPreview(1);
      } catch (err) {
        console.error('Error cargando PDF de preview:', err);
        statusMsg.textContent = 'No se pudo cargar la muestra en este momento. Verifica el nombre del archivo en el bucket PRIMERAS_PAGINAS.';
      }
    }

    async function renderizarPaginaPreview(numPagina) {
      if (!previewPdfDoc) return;
      if (previewIsRendering) {
        previewPagePending = numPagina;
        return;
      }
      previewIsRendering = true;

      try {
        const page = await previewPdfDoc.getPage(numPagina);
        const stage = document.getElementById('preview-canvas-stage');
        const canvas = document.getElementById('preview-pdf-canvas');
        const ctx = canvas.getContext('2d');

        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(280, stage.clientWidth - 40);
        const fitScale = Math.min(1.4, availableWidth / baseViewport.width);
        const finalScale = fitScale * previewUserScale;
        const outputScale = window.devicePixelRatio || 1;

        const viewport = page.getViewport({ scale: finalScale });
        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        await page.render({
          canvasContext: ctx,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
          viewport: viewport
        }).promise;

        stage.scrollTop = 0;
        previewCurrentPage = numPagina;
        document.getElementById('preview-page-num').textContent = previewCurrentPage;
        document.getElementById('prev-demo-btn').disabled = previewCurrentPage <= 1;
        document.getElementById('next-demo-btn').disabled = previewCurrentPage >= previewTotalPages;
      } finally {
        previewIsRendering = false;
        if (previewPagePending !== null) {
          const next = previewPagePending;
          previewPagePending = null;
          renderizarPaginaPreview(next);
        }
      }
    }

    function cambiarPaginaPreview(delta) {
      if (!previewPdfDoc) return;
      const destino = previewCurrentPage + delta;
      if (destino >= 1 && destino <= previewTotalPages) {
        renderizarPaginaPreview(destino);
      }
    }

    function ajustarZoomPreview(delta) {
      if (!previewPdfDoc) return;
      previewUserScale = Math.min(1.75, Math.max(0.75, +(previewUserScale + delta).toFixed(2)));
      renderizarPaginaPreview(previewCurrentPage);
    }

    function renderPreviewFotos(listaArchivos) {
      const track = document.getElementById('preview-photos-track');
      const dots = document.getElementById('preview-photos-dots');
      track.innerHTML = '';
      dots.innerHTML = '';
      if (previewPhotoTimer) clearInterval(previewPhotoTimer);
      previewPhotoIdx = 0;

      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="540" height="310" viewBox="0 0 540 310"><rect width="100%" height="100%" fill="%23161616"/><text x="50%" y="50%" fill="%23CC9A48" font-family="sans-serif" font-size="14" text-anchor="middle">Galería fotográfica del autor</text></svg>`;
      const items = listaArchivos.length > 0 ? listaArchivos.map(a => obtenerUrlArchivoPreview(a, fallbackSVG)) : [fallbackSVG];

      items.forEach((src, i) => {
        const slide = document.createElement('div');
        slide.className = 'preview-photo-slide';
        const img = document.createElement('img');
        img.src = src;
        img.alt = `Fotografía ${i + 1}`;
        img.loading = 'lazy';
        img.onerror = function() {
          this.onerror = null;
          this.src = fallbackSVG;
        };
        slide.appendChild(img);
        track.appendChild(slide);

        if (items.length > 1) {
          const dot = document.createElement('div');
          dot.className = `lux-dot ${i === 0 ? 'active' : ''}`;
          dot.onclick = () => moverCarruselPreview('photos', i, items.length);
          dots.appendChild(dot);
        }
      });

      if (items.length > 1) {
        previewPhotoTimer = setInterval(() => moverCarruselPreview('photos', previewPhotoIdx + 1, items.length), 4500);
      }
    }

    function renderPreviewOtrosLibros(listaLibros) {
      const track = document.getElementById('preview-books-track');
      const dots = document.getElementById('preview-books-dots');
      track.innerHTML = '';
      dots.innerHTML = '';
      if (previewBookTimer) clearInterval(previewBookTimer);
      previewBookIdx = 0;

      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="170" height="235" viewBox="0 0 170 235"><rect width="100%" height="100%" fill="%2313361C"/><text x="50%" y="50%" fill="%23CC9A48" font-family="serif" font-size="13" text-anchor="middle">Obra previa</text></svg>`;
      const items = listaLibros.length > 0 ? listaLibros : [{ titulo: 'Próximas obras del autor', portada: fallbackSVG }];

      items.forEach((libro, i) => {
        const slide = document.createElement('div');
        slide.className = 'preview-otherbook-slide';
        const img = document.createElement('img');
        img.src = libro.portada || fallbackSVG;
        img.alt = libro.titulo || 'Obra del autor';
        img.loading = 'lazy';
        img.onerror = function() {
          this.onerror = null;
          this.src = fallbackSVG;
        };
        slide.appendChild(img);

        if (libro.titulo) {
          const cap = document.createElement('span');
          cap.className = 'preview-otherbook-caption';
          cap.textContent = libro.titulo;
          slide.appendChild(cap);
        }
        track.appendChild(slide);

        if (items.length > 1) {
          const dot = document.createElement('div');
          dot.className = `lux-dot ${i === 0 ? 'active' : ''}`;
          dot.onclick = () => moverCarruselPreview('books', i, items.length);
          dots.appendChild(dot);
        }
      });

      if (items.length > 1) {
        previewBookTimer = setInterval(() => moverCarruselPreview('books', previewBookIdx + 1, items.length), 4800);
      }
    }

    function moverCarruselPreview(tipo, nuevoIdx, total) {
      if (total <= 1) return;
      if (tipo === 'photos') {
        previewPhotoIdx = (nuevoIdx + total) % total;
        document.getElementById('preview-photos-track').style.transform = `translateX(-${previewPhotoIdx * 100}%)`;
        document.querySelectorAll('#preview-photos-dots .lux-dot').forEach((d, idx) => d.classList.toggle('active', idx === previewPhotoIdx));
      } else {
        previewBookIdx = (nuevoIdx + total) % total;
        document.getElementById('preview-books-track').style.transform = `translateX(-${previewBookIdx * 100}%)`;
        document.querySelectorAll('#preview-books-dots .lux-dot').forEach((d, idx) => d.classList.toggle('active', idx === previewBookIdx));
      }
    }

    function renderPreviewEntrevista(autor, textoEntrevista) {
      const wrap = document.getElementById('preview-qa-list');
      const heading = document.getElementById('preview-interview-title');
      heading.textContent = autor ? `Conversación con ${autor}` : 'Diálogo sobre el proceso de escritura';
      wrap.innerHTML = '';

      if (!textoEntrevista || !textoEntrevista.trim()) {
        wrap.innerHTML = '<p style="color: var(--lux-pearl); opacity: 0.8;">Entrevista en preparación.</p>';
        return;
      }

      const lineas = textoEntrevista.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const pares = [];
      let actual = null;

      lineas.forEach(linea => {
        if (/^P\s*:/i.test(linea) || (linea.startsWith('¿') && linea.endsWith('?'))) {
          if (actual) pares.push(actual);
          actual = { p: linea.replace(/^P\s*:\s*/i, ''), r: '' };
        } else if (/^R\s*:/i.test(linea)) {
          const resp = linea.replace(/^R\s*:\s*/i, '');
          if (actual) {
            actual.r = actual.r ? `${actual.r} ${resp}` : resp;
          } else {
            pares.push({ p: '', r: resp });
          }
        } else if (actual) {
          actual.r = actual.r ? `${actual.r} ${linea}` : linea;
        }
      });
      if (actual) pares.push(actual);

      pares.forEach(par => {
        const card = document.createElement('div');
        card.className = 'preview-qa-item';
        if (par.p) {
          const qEl = document.createElement('p');
          qEl.className = 'preview-q';
          qEl.textContent = par.p;
          card.appendChild(qEl);
        }
        if (par.r) {
          const aEl = document.createElement('p');
          aEl.className = 'preview-a';
          aEl.textContent = par.r;
          card.appendChild(aEl);
        }
        wrap.appendChild(card);
      });
    }

    function actualizarOtrosLibrosPreview() {
      if (!previewItems || previewItems.length === 0) return;
      const item = previewItems[previewActiveIdx];
      if (!item) return;

      const librosDelAutor = (librosData || []).filter(l =>
        (l.autor || '').toLowerCase().trim() === (item.autor || '').toLowerCase().trim() &&
        (l.titulo || '').toLowerCase().trim() !== (item.titulo || '').toLowerCase().trim()
      ).map(l => ({
        titulo: l.titulo || '',
        portada: obtenerUrlPortada(l)
      }));

      const extrasRaw = (item.otros_libros || '').split(',').map(s => s.trim()).filter(Boolean);
      extrasRaw.forEach(archivo => {
        librosDelAutor.push({
          titulo: '',
          portada: obtenerUrlArchivoPreview(archivo, '')
        });
      });
      renderPreviewOtrosLibros(librosDelAutor);
    }

    async function loadPreviewItems() {
      const fallbackDemo = [
        {
          id: 'demo-1',
          titulo: 'El Reino (Adelanto de edición)',
          autor: 'Augusto Aníbal Toledo',
          sinopsis: 'Una exploración poética reunida entre 2008 y 2026 donde la memoria, el territorio y la palabra indagada dialogan en un solo cuerpo.',
          portada_url: '',
          pdf_muestra_url: '',
          enlace_compra: '',
          fotos_galeria: '',
          otros_libros: '',
          entrevista: 'P: ¿Cómo nace este libro?\nR: Surge de una decantación de textos escritos a lo largo de dieciocho años, buscando aquello que permanece intacto cuando se retira el artificio.\n\nP: ¿Qué encontrará el lector en estas primeras páginas?\nR: El umbral de un territorio verbal que exige lectura pausada y atención al ritmo interno de cada verso.'
        }
      ];

      if (!supabaseClient) {
        if (!previewItems || previewItems.length === 0) {
          previewItems = fallbackDemo;
          renderPortadaMagazine('preview');
        }
        return;
      }

      let cambio = false;
      try {
        const { data, error } = await supabaseClient
          .from('primeras_paginas')
          .select('*')
          .eq('activo', true)
          .order('id', { ascending: false });

        if (!error && data && data.length > 0) {
          previewItems = data;
          cambio = guardarCacheLocal(CACHE_KEYS.preview, previewItems);
        } else if (!previewItems || previewItems.length === 0) {
          previewItems = fallbackDemo;
          cambio = true;
        }
      } catch (err) {
        console.error('Error cargando Preview:', err.message);
        if (!previewItems || previewItems.length === 0) {
          previewItems = fallbackDemo;
          cambio = true;
        }
      }

      if (cambio || !previewPintadoEnPortada) {
        renderPortadaMagazine('preview');
      }

      if (document.getElementById('view-preview').classList.contains('active-view')) {
        if (pendingDeepLink.seccion === 'preview' && pendingDeepLink.id) {
          const foundIdx = previewItems.findIndex(p => String(p.id) === String(pendingDeepLink.id));
          if (foundIdx >= 0) previewActiveIdx = foundIdx;
          pendingDeepLink = { seccion: null, id: null };
          renderPreviewTabs();
          seleccionarPreviewItem(previewActiveIdx);
        } else if (cambio || !previewPdfDoc) {
          renderPreviewTabs();
          seleccionarPreviewItem(previewActiveIdx < previewItems.length ? previewActiveIdx : 0);
        }
      }
    }

    /* =====================================================================
       LÓGICA DE SALA DE LECTURA (PORTADAS HORIZONTALES + PDF.js)
       ===================================================================== */
    function abrirEnSala(libroId) {
      irASeccion('sala');
      const idx = salaLibrosLegibles.findIndex(item => String(item.id) === String(libroId));
      if (idx >= 0) {
        cargarLibroEnSala(idx);
      }
    }

    function prepararPortadasSala() {
      salaLibrosLegibles = (librosData || []).filter(esPDFLegibleEnSala);
      const listEl = document.getElementById('sala-book-list');
      if (!listEl) return;

      listEl.innerHTML = '';

      if (salaLibrosLegibles.length === 0) {
        salaPortadasPintadas = false;
        listEl.innerHTML = '<p style="font-size: 0.85rem; color: var(--text-muted); padding: 8px;">Cargando portadas...</p>';
        return;
      }

      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="112" height="162" viewBox="0 0 112 162"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;

      salaLibrosLegibles.forEach((libro, idx) => {
        const titulo = libro.titulo || libro.title || 'Sin Título';
        const portada = obtenerUrlPortada(libro);

        const btn = document.createElement('button');
        btn.className = 'sala-cover-item';
        btn.title = titulo;
        btn.setAttribute('aria-label', titulo);
        btn.dataset.salaIdx = idx;
        btn.onclick = () => cargarLibroEnSala(idx);

        const img = document.createElement('img');
        img.src = portada;
        img.alt = titulo;
        img.loading = idx < 4 ? 'eager' : 'lazy';
        img.onerror = function() {
          this.onerror = null;
          this.src = fallbackSVG;
        };

        btn.appendChild(img);
        listEl.appendChild(btn);
      });

      salaPortadasPintadas = true;
    }

    function inicializarSalaDeLectura(forzarPortadas = false) {
      if (forzarPortadas || !salaPortadasPintadas) {
        prepararPortadasSala();
      } else {
        salaLibrosLegibles = (librosData || []).filter(esPDFLegibleEnSala);
      }

      if (pendingDeepLink.seccion === 'sala' && pendingDeepLink.id && salaLibrosLegibles.length > 0) {
        const foundIdx = salaLibrosLegibles.findIndex(item => String(item.id) === String(pendingDeepLink.id));
        if (foundIdx >= 0) {
          pendingDeepLink = { seccion: null, id: null };
          cargarLibroEnSala(foundIdx);
          return;
        }
      }

      if (!salaLibroActual && salaLibrosLegibles.length > 0) {
        cargarLibroEnSala(0);
      } else if (salaLibroActual) {
        const activoIdx = salaLibrosLegibles.findIndex(item => String(item.id) === String(salaLibroActual.id));
        marcarPortadaActivaSala(activoIdx >= 0 ? activoIdx : 0);
      }
    }

    function marcarPortadaActivaSala(idx) {
      const botones = document.querySelectorAll('.sala-cover-item');
      botones.forEach((btn, i) => {
        const esActivo = i === idx;
        btn.classList.toggle('active', esActivo);
        if (esActivo) {
          btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        }
      });
    }

    function asegurarBotonCopiarSala() {
      const controlsWrap = document.querySelector('.sala-controls');
      if (!controlsWrap || document.getElementById('sala-copy-link-btn')) return;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.id = 'sala-copy-link-btn';
      copyBtn.className = 'sala-ctrl-btn';
      copyBtn.textContent = 'Copiar enlace';
      copyBtn.onclick = () => copiarEnlaceActual(copyBtn);
      controlsWrap.appendChild(copyBtn);
    }

    async function cargarLibroEnSala(idx) {
      const libro = salaLibrosLegibles[idx];
      if (!libro) return;

      salaLibroActual = libro;
      marcarPortadaActivaSala(idx);

      /* Sincronizar URL compartible si la Sala de Lectura está activa */
      if (document.getElementById('view-sala').classList.contains('active-view') && libro.id) {
        try {
          history.replaceState(null, '', `${window.location.pathname}?seccion=sala&id=${encodeURIComponent(libro.id)}`);
        } catch (_) {}
      }
      asegurarBotonCopiarSala();

      const titulo = libro.titulo || libro.title || 'Sin Título';
      const autor = libro.autor || libro.author || '';
      const ano = libro.ano || libro.year || '';
      document.getElementById('sala-doc-title').textContent = titulo;
      document.getElementById('sala-doc-author').textContent = `${autor}${ano ? ' • ' + ano : ''}`;

      const canvas = document.getElementById('pdf-render-canvas');
      const statusMsg = document.getElementById('sala-status-msg');
      canvas.style.display = 'none';
      statusMsg.style.display = 'block';
      statusMsg.textContent = 'Abriendo ejemplar en sala...';

      pdfCurrentPage = 1;
      pdfUserScale = 1.0;
      document.getElementById('pdf-page-input').value = 1;
      document.getElementById('pdf-total-pages').textContent = '…';
      document.getElementById('pdf-prev-page').disabled = true;
      document.getElementById('pdf-next-page').disabled = true;

      const urlPdf = obtenerUrlPDF(libro);

      const pdfjs = await asegurarPdfJs();
      if (!pdfjs) {
        statusMsg.textContent = 'No se pudo iniciar el lector integrado. Puedes descargar el archivo directamente.';
        return;
      }

      try {
        const loadingTask = pdfjs.getDocument(urlPdf);
        pdfDocInstance = await loadingTask.promise;
        pdfTotalPages = pdfDocInstance.numPages;

        document.getElementById('pdf-total-pages').textContent = pdfTotalPages;
        document.getElementById('pdf-page-input').max = pdfTotalPages;

        statusMsg.style.display = 'none';
        canvas.style.display = 'block';
        renderizarPaginaPDF(1);
      } catch (err) {
        console.error('Error al abrir PDF en sala:', err);
        statusMsg.textContent = 'Este documento no pudo previsualizarse en línea. Utiliza el botón Descargar.';
      }
    }

    async function renderizarPaginaPDF(numPagina) {
      if (!pdfDocInstance) return;
      if (pdfIsRendering) {
        pdfPagePending = numPagina;
        return;
      }
      pdfIsRendering = true;

      try {
        const page = await pdfDocInstance.getPage(numPagina);
        const stage = document.getElementById('sala-canvas-stage');
        const canvas = document.getElementById('pdf-render-canvas');
        const ctx = canvas.getContext('2d');

        const baseViewport = page.getViewport({ scale: 1 });
        const availableWidth = Math.max(280, stage.clientWidth - 40);
        const fitScale = Math.min(1.45, availableWidth / baseViewport.width);
        const finalScale = fitScale * pdfUserScale;
        const outputScale = window.devicePixelRatio || 1;

        const viewport = page.getViewport({ scale: finalScale });
        canvas.width = Math.floor(viewport.width * outputScale);
        canvas.height = Math.floor(viewport.height * outputScale);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const renderContext = {
          canvasContext: ctx,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
          viewport: viewport
        };

        await page.render(renderContext).promise;
        stage.scrollTop = 0;

        pdfCurrentPage = numPagina;
        document.getElementById('pdf-page-input').value = pdfCurrentPage;
        document.getElementById('pdf-prev-page').disabled = pdfCurrentPage <= 1;
        document.getElementById('pdf-next-page').disabled = pdfCurrentPage >= pdfTotalPages;
      } finally {
        pdfIsRendering = false;
        if (pdfPagePending !== null) {
          const next = pdfPagePending;
          pdfPagePending = null;
          renderizarPaginaPDF(next);
        }
      }
    }

    function cambiarPaginaPDF(delta) {
      if (!pdfDocInstance) return;
      const destino = pdfCurrentPage + delta;
      if (destino >= 1 && destino <= pdfTotalPages) {
        renderizarPaginaPDF(destino);
      }
    }

    function irAPaginaPDF(valor) {
      if (!pdfDocInstance) return;
      const num = parseInt(valor, 10);
      if (!isNaN(num) && num >= 1 && num <= pdfTotalPages) {
        renderizarPaginaPDF(num);
      } else {
        document.getElementById('pdf-page-input').value = pdfCurrentPage;
      }
    }

    function ajustarZoomPDF(delta) {
      if (!pdfDocInstance) return;
      pdfUserScale = Math.min(1.8, Math.max(0.7, +(pdfUserScale + delta).toFixed(2)));
      renderizarPaginaPDF(pdfCurrentPage);
    }

    function descargarDesdeSala() {
      if (!salaLibroActual) return;
      const url = obtenerUrlPDF(salaLibroActual);
      const titulo = (salaLibroActual.titulo || 'obra-cartapecora').replace(/[^a-z0-9]/gi, '_').toLowerCase();
      downloadPDF(url, `${titulo}.pdf`);
    }

    /* =====================================================================
       RENDERIZADO DE GRILLAS (OBRAS, AUTORES, ESTUDIO EDITORIAL)
       ===================================================================== */
    function renderGridObras(libros) {
      const gridContainer = document.getElementById('obras-grid-container');
      gridContainer.innerHTML = '';
      if (!libros || libros.length === 0) {
        gridContainer.innerHTML = '<p style="color: var(--text-muted); text-align: center; grid-column: 1/-1;">No hay obras disponibles.</p>';
        return;
      }
      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="220" height="330" viewBox="0 0 220 330"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;

      libros.forEach((libro, idx) => {
        const idLibro = libro.id || `grid-${idx}`;
        const titulo = libro.titulo || libro.title || 'Sin Título';
        const autor = libro.autor || libro.author || 'Autor Desconocido';
        const ano = libro.ano || libro.year || '';
        const genero = libro.genero || libro.genre || '';
        const resenaCompleta = libro.resena || libro.description || libro.sinopsis || 'Sin reseña.';
        const isbn = libro.isbn || '';
        const depositoLegal = libro['deposito legal'] || libro.deposito_legal || '';

        const palabrasResena = resenaCompleta.trim().split(/\s+/);
        const esResenaLarga = palabrasResena.length > 28;
        const resenaInicial = esResenaLarga ? palabrasResena.slice(0, 28).join(' ') + '...' : resenaCompleta;
        const resenaCodificada = encodeURIComponent(resenaCompleta);

        let metaExtraText = [];
        if (isbn) metaExtraText.push(`ISBN: ${isbn}`);
        if (depositoLegal) metaExtraText.push(`D.L.: ${depositoLegal}`);
        const metaExtraHTML = metaExtraText.length > 0 ? `<p class="book-meta-extra">${metaExtraText.join('  |  ')}</p>` : '';

        const url_portada = obtenerUrlPortada(libro);
        const url_pdf = obtenerUrlPDF(libro);
        const legibleEnSala = esPDFLegibleEnSala(libro);
        const esDOI = url_pdf.includes('doi.org');
        const textoBoton = esDOI ? 'Ver repositorio' : 'Descargar PDF';
        const etiquetaTipo = esDOI ? 'DOI' : 'PDF';

        const card = document.createElement('div');
        card.className = 'obra-card-item';
        card.innerHTML = `
          <div class="cover-wrapper">
            <img src="${url_portada}" alt="Portada" loading="lazy" onerror="this.onerror=null; this.src='${fallbackSVG}'">
          </div>
          <div class="book-info">
            <h3 class="book-title">${titulo}</h3>
            <p class="book-author">${autor} ${ano ? '• ' + ano : ''}</p>
            ${metaExtraHTML}
            <div class="book-tags">
              ${genero ? `<span class="tag">${genero.toLowerCase()}</span>` : ''}
              <span class="tag">${etiquetaTipo}</span>
            </div>
            <p class="book-description">
              <span id="grid-resena-text-${idLibro}">${resenaInicial}</span>
              ${esResenaLarga ? `
                <button 
                  id="grid-resena-btn-${idLibro}" 
                  class="btn-toggle-inline" 
                  data-expanded="false" 
                  onclick="toggleTextoInSitu('${idLibro}', 'grid-resena', '${resenaCodificada}', 28)"
                > (Seguir leyendo...)</button>
              ` : ''}
            </p>
            <div class="book-actions">
              ${legibleEnSala ? `<button class="btn btn-accent" onclick="abrirEnSala('${idLibro}')">Leer en sala</button>` : ''}
              ${url_pdf !== '#' ? `<button class="btn" onclick="downloadPDF('${url_pdf}', '${titulo.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.pdf')">${textoBoton}</button>` : ''}
            </div>
          </div>
        `;
        gridContainer.appendChild(card);
      });
    }

    function renderGridAutores(autores) {
      const gridContainer = document.getElementById('autores-grid-container');
      gridContainer.innerHTML = '';
      if (!autores || autores.length === 0) {
        gridContainer.innerHTML = '<p style="color: var(--text-muted); text-align: center; grid-column: 1/-1;">No hay autores.</p>';
        return;
      }
      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="150" height="150" viewBox="0 0 150 150"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;

      autores.forEach((autorItem, idx) => {
        const idAutor = autorItem.id || `autor-${idx}`;
        const nombre = autorItem.nombre || autorItem.name || 'Sin Nombre';
        const biografiaCompleta = autorItem.biodata || autorItem.biografia || autorItem.bio || 'Sin biografía.';
        
        const palabrasBio = biografiaCompleta.trim().split(/\s+/);
        const esBioLarga = palabrasBio.length > 35;
        const bioInicial = esBioLarga ? palabrasBio.slice(0, 35).join(' ') + '...' : biografiaCompleta;
        const bioCodificada = encodeURIComponent(biografiaCompleta);

        const urlFoto = obtenerUrlFotoAutor(autorItem);

        const card = document.createElement('div');
        card.className = 'obra-card-item';
        card.innerHTML = `
          <div class="author-avatar-wrapper">
            <img src="${urlFoto}" alt="Foto" loading="lazy" onerror="this.onerror=null; this.src='${fallbackSVG}'">
          </div>
          <div class="book-info">
            <h3 class="book-title" style="font-size: 1.3rem; cursor: default;">${nombre}</h3>
            <p class="author-bio">
              <span id="bio-text-${idAutor}">${bioInicial}</span>
              ${esBioLarga ? `
                <button 
                  id="bio-btn-${idAutor}" 
                  class="btn-toggle-inline" 
                  data-expanded="false" 
                  onclick="toggleTextoInSitu('${idAutor}', 'bio', '${bioCodificada}', 35)"
                > (Seguir leyendo...)</button>
              ` : ''}
            </p>
          </div>
        `;
        gridContainer.appendChild(card);
      });
    }

    function renderStudioContenido(filas) {
      const slidesTrack = document.getElementById('studio-slides-track');
      const dotsWrap = document.getElementById('studio-slider-dots');
      const altBlocksWrap = document.getElementById('studio-alt-blocks');

      const fallbackSlideSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="320" height="310" viewBox="0 0 320 310"><rect width="100%" height="100%" rx="18" fill="%23d8d3cd"/></svg>`;
      const fallbackBlockSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="500" height="360" viewBox="0 0 500 360"><rect width="100%" height="100%" fill="%233B3028"/></svg>`;

      let slides = (filas || []).filter(f => (f.tipo || '').toLowerCase() === 'slide');
      let bloques = (filas || []).filter(f => (f.tipo || '').toLowerCase() === 'bloque');

      if (slides.length === 0) {
        slides = [
          {
            etiqueta: 'Proyecto Editorial Integral',
            titulo: 'Proyectamos tu idea hasta convertirla en libro',
            descripcion: 'Desde la arquitectura inicial del manuscrito hasta su edición final en papel o formato digital con identidad visual propia.',
            boton_texto: 'Iniciar mi libro',
            imagen: ''
          },
          {
            etiqueta: 'Edición Impresa & Digital',
            titulo: 'Diseño interior limpio y cubiertas con carácter',
            descripcion: 'Maquetación pensada para una lectura cómoda, respetando proporciones tipográficas y estándares de publicación.',
            boton_texto: 'Solicitar cotización',
            imagen: ''
          }
        ];
      }

      if (bloques.length === 0) {
        bloques = [
          {
            etiqueta: 'Acompañamiento Personalizado',
            titulo: 'Lo más importante es la voz de tu libro',
            descripcion: 'No aplicamos plantillas en serie. Revisamos contigo la estructura, el estilo y el sentido de cada capítulo para que el resultado final responda fielmente a tu intención como autor.',
            boton_texto: 'Conversemos sobre tu obra',
            imagen: ''
          },
          {
            etiqueta: 'Edición en Papel y Digital',
            titulo: 'De la mesa de corrección a manos de los lectores',
            descripcion: 'Preparamos archivos maestros tanto para tirajes impresos como para circulación virtual, integrando además la obra en el archivo regional de La Cartapecora.',
            boton_texto: 'Consultar modalidades',
            imagen: ''
          }
        ];
      }

      slidesTrack.innerHTML = '';
      dotsWrap.innerHTML = '';
      slides.forEach((s, i) => {
        const imgUrl = obtenerUrlArchivoEdicion(s.imagen, fallbackSlideSVG);
        const slideEl = document.createElement('div');
        slideEl.className = 'studio-slide';
        slideEl.innerHTML = `
          <div class="studio-slide-copy">
            ${s.etiqueta ? `<span class="studio-kicker">${s.etiqueta}</span>` : ''}
            <h2 class="studio-slide-title">${s.titulo || ''}</h2>
            <p class="studio-slide-desc">${s.descripcion || ''}</p>
            <button class="btn" style="margin-top: 6px;" onclick="abrirContacto()">${s.boton_texto || 'Consultar'}</button>
          </div>
          <div class="studio-slide-visual">
            <img src="${imgUrl}" alt="${s.titulo || 'Estudio Editorial'}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackSlideSVG}'">
          </div>
        `;
        slidesTrack.appendChild(slideEl);

        const dot = document.createElement('div');
        dot.className = `dot ${i === 0 ? 'active' : ''}`;
        dot.addEventListener('click', () => moverStudioSlide(i, slides.length));
        dotsWrap.appendChild(dot);
      });

      iniciarAutoSlideStudio(slides.length);

      altBlocksWrap.innerHTML = '';
      bloques.forEach((b, i) => {
        const imgUrl = obtenerUrlArchivoEdicion(b.imagen, fallbackBlockSVG);
        const card = document.createElement('article');
        card.className = `studio-alt-card ${i % 2 === 1 ? 'reverse' : ''}`;
        card.innerHTML = `
          <div class="studio-alt-media">
            <img src="${imgUrl}" alt="${b.titulo || ''}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackBlockSVG}'">
          </div>
          <div class="studio-alt-body">
            ${b.etiqueta ? `<span class="studio-kicker">${b.etiqueta}</span>` : ''}
            <h3>${b.titulo || ''}</h3>
            <p>${b.descripcion || ''}</p>
            <button class="btn" style="margin-top: 8px;" onclick="abrirContacto()">${b.boton_texto || 'Contáctanos'}</button>
          </div>
        `;
        altBlocksWrap.appendChild(card);
      });
    }

    function moverStudioSlide(nuevoIdx, total) {
      if (total <= 0) return;
      studioSlideIdx = (nuevoIdx + total) % total;
      const track = document.getElementById('studio-slides-track');
      if (track) track.style.transform = `translateX(-${studioSlideIdx * 100}%)`;
      document.querySelectorAll('#studio-slider-dots .dot').forEach((d, idx) => {
        d.classList.toggle('active', idx === studioSlideIdx);
      });
    }

    function iniciarAutoSlideStudio(total) {
      if (studioAutoTimer) clearInterval(studioAutoTimer);
      if (total <= 1) return;
      studioAutoTimer = setInterval(() => {
        moverStudioSlide(studioSlideIdx + 1, total);
      }, 5000);

      const sliderBox = document.getElementById('studio-auto-slider');
      if (sliderBox) {
        sliderBox.onmouseenter = () => clearInterval(studioAutoTimer);
        sliderBox.onmouseleave = () => {
          clearInterval(studioAutoTimer);
          studioAutoTimer = setInterval(() => moverStudioSlide(studioSlideIdx + 1, total), 5000);
        };
      }
    }

    function renderGridEdicion(proyectos) {
      const gridContainer = document.getElementById('edicion-grid-container');
      gridContainer.innerHTML = '';
      if (!proyectos || proyectos.length === 0) {
        gridContainer.innerHTML = '<p style="color: var(--text-muted); text-align: center; grid-column: 1/-1;">Próximamente publicaremos el catálogo de obras editadas bajo nuestro sello.</p>';
        return;
      }
      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="165" height="235" viewBox="0 0 165 235"><rect width="100%" height="100%" fill="%23d8d3cd"/></svg>`;

      proyectos.forEach((item, idx) => {
        const idItem = item.id || `edicion-${idx}`;
        const titulo = item.titulo || 'Sin Título';
        const autor = item.autor || '';
        const ano = item.ano || '';
        const alcance = item.alcance || 'Edición integral';
        const formato = item.formato || '';
        const resenaCompleta = item.resena || '';

        const palabras = resenaCompleta.trim().split(/\s+/);
        const esLarga = palabras.length > 28;
        const resenaInicial = esLarga ? palabras.slice(0, 28).join(' ') + '...' : resenaCompleta;
        const resenaCodificada = encodeURIComponent(resenaCompleta);
        const urlPortada = obtenerUrlArchivoEdicion(item.imagen || item.url_portada || item.portada, fallbackSVG);

        const card = document.createElement('article');
        card.className = 'edicion-case-card';
        card.innerHTML = `
          <div class="edicion-cover">
            <img src="${urlPortada}" alt="Portada ${titulo}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackSVG}'">
          </div>
          <div class="edicion-details">
            <h3 class="book-title" style="font-size: 1.35rem;">${titulo}</h3>
            ${autor || ano ? `<p class="book-author">${autor}${autor && ano ? ' • ' : ''}${ano}</p>` : ''}
            <div class="book-tags">
              <span class="tag">${alcance}</span>
              ${formato ? `<span class="tag">${formato}</span>` : ''}
            </div>
            ${resenaCompleta ? `
              <p class="book-description" style="margin-top: 4px;">
                <span id="edicion-resena-text-${idItem}">${resenaInicial}</span>
                ${esLarga ? `
                  <button 
                    id="edicion-resena-btn-${idItem}" 
                    class="btn-toggle-inline" 
                    data-expanded="false" 
                    onclick="toggleTextoInSitu('${idItem}', 'edicion-resena', '${resenaCodificada}', 28)"
                  > (Seguir leyendo...)</button>
                ` : ''}
              </p>
            ` : ''}
            <div class="book-actions" style="margin-top: 14px;">
              <button class="btn" onclick="abrirContacto()">Cotizar proyecto similar</button>
            </div>
          </div>
        `;
        gridContainer.appendChild(card);
      });
    }

    /* =====================================================================
       LÓGICA DE TALLERES (AUTO-SLIDER + FICHA COMPLETA AL CLIC)
       ===================================================================== */
    function obtenerUrlFotoTaller(taller) {
      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="1140" height="540" viewBox="0 0 1140 540"><rect width="100%" height="100%" fill="%232B231D"/></svg>`;
      let rawFoto = (taller.foto_url || taller.imagen || taller.url_portada || taller.portada || '').trim();
      if (rawFoto) {
        if (rawFoto.startsWith('http://') || rawFoto.startsWith('https://')) return rawFoto;
        const cleanFile = decodeURIComponent(rawFoto).replace(/^\//, '');
        return `${SUPABASE_URL}/storage/v1/object/public/TALLERES/${encodeURIComponent(cleanFile)}`;
      }
      return fallbackSVG;
    }

    function seleccionarTaller(index, hacerScroll = false) {
      if (totalTalleresSlides === 0) return;
      currentTallerIndex = (index + totalTalleresSlides) % totalTalleresSlides;

      const track = document.getElementById('talleres-slider-track');
      if (track) track.style.transform = `translateX(-${currentTallerIndex * 100}%)`;

      document.querySelectorAll('#talleres-slider-dots .dot').forEach((dot, idx) => {
        dot.classList.toggle('active', idx === currentTallerIndex);
      });

      renderDetalleTaller(talleresData[currentTallerIndex]);

      if (hacerScroll) {
        const destino = document.getElementById('taller-detalle-anchor');
        if (destino) destino.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    function iniciarAutoSlideTalleres() {
      if (talleresAutoTimer) clearInterval(talleresAutoTimer);
      if (totalTalleresSlides <= 1) return;

      talleresAutoTimer = setInterval(() => {
        seleccionarTaller(currentTallerIndex + 1, false);
      }, 5500);

      const showcase = document.getElementById('taller-auto-showcase');
      if (showcase) {
        showcase.onmouseenter = () => clearInterval(talleresAutoTimer);
        showcase.onmouseleave = () => {
          clearInterval(talleresAutoTimer);
          talleresAutoTimer = setInterval(() => seleccionarTaller(currentTallerIndex + 1, false), 5500);
        };
      }
    }

    function renderDetalleTaller(taller) {
      const panel = document.getElementById('taller-detail-panel');
      if (!panel || !taller) return;

      const idTaller = taller.id || '';
      const titulo = taller.titulo || 'Taller sin título';
      const subtitulo = taller.subtitulo || '';
      const resenaCompleta = taller.resena || 'Sin descripción disponible.';
      const tieneProtocolo = ['2', '4'].includes(String(idTaller));

      panel.innerHTML = `
        <span class="studio-kicker">Programa seleccionado</span>
        <h3 class="taller-slide-title">${titulo}</h3>
        ${subtitulo ? `<p class="taller-slide-subtitle">${subtitulo}</p>` : ''}
        <p class="taller-slide-desc">${resenaCompleta}</p>

        <div style="margin-top: 12px; display: flex; flex-wrap: wrap; gap: 12px;">
          <button class="btn" onclick="abrirContacto()">Inscribirme o consultar</button>
        </div>

        ${tieneProtocolo ? `
        <div class="taller-trial-box">
          <h4 style="font-size: 0.92rem; color: var(--brand-accent); font-weight: 700;">¿Quieres probar cómo funciona antes de inscribirte?</h4>
          <p style="font-size: 0.88rem; line-height: 1.55; color: var(--text-dark);">
            Accede de forma instantánea al protocolo de escritura de 10 minutos diseñado para destrabar la mente y activar el rigor expresivo.
          </p>
          <div class="taller-trial-form">
            <input type="email" id="email-input-${idTaller}" placeholder="Tu correo electrónico (opcional)">
            <button class="btn" onclick="solicitarEjercicio('${idTaller}')">Descargar ejercicio gratuito</button>
          </div>
        </div>
        ` : ''}
      `;
    }

    function aplicarTalleresData(talleres) {
      if (!talleres || talleres.length === 0) return;

      const generalTaller = talleres.find(t => (t.titulo || '').toLowerCase().includes('reseña') || t.id === 1) || talleres[0];
      if (generalTaller && generalTaller.resena) {
        document.getElementById('taller-resena-general').innerHTML = `<div>${generalTaller.resena}</div>`;
      }

      const listaTalleres = talleres.filter(t => t !== generalTaller && t.id !== generalTaller.id && !(t.titulo || '').toLowerCase().includes('reseña'));
      talleresData = listaTalleres;
      totalTalleresSlides = listaTalleres.length;

      const track = document.getElementById('talleres-slider-track');
      const dotsContainer = document.getElementById('talleres-slider-dots');
      track.innerHTML = '';
      dotsContainer.innerHTML = '';

      if (totalTalleresSlides === 0) {
        document.getElementById('taller-detail-panel').innerHTML = '<p style="color: var(--text-muted);">No hay talleres específicos registrados.</p>';
        return;
      }

      const fallbackSVG = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/200/svg" width="1140" height="540" viewBox="0 0 1140 540"><rect width="100%" height="100%" fill="%232B231D"/></svg>`;

      listaTalleres.forEach((taller, idx) => {
        const imgUrl = obtenerUrlFotoTaller(taller);
        const slide = document.createElement('div');
        slide.className = 'taller-hero-slide';
        slide.onclick = () => {
          clearInterval(talleresAutoTimer);
          seleccionarTaller(idx, true);
        };

        slide.innerHTML = `
          <img src="${imgUrl}" alt="${taller.titulo || 'Taller'}" loading="lazy" onerror="this.onerror=null; this.src='${fallbackSVG}'">
          <div class="taller-hero-caption">
            <span class="taller-hero-badge">Taller Virtual • ${idx + 1} de ${totalTalleresSlides}</span>
            <h2>${taller.titulo || 'Taller sin título'}</h2>
            ${taller.subtitulo ? `<p>${taller.subtitulo}</p>` : ''}
            <span class="taller-hero-cta">Presiona para ver el programa completo ↓</span>
          </div>
        `;
        track.appendChild(slide);

        const dot = document.createElement('div');
        dot.className = `dot ${idx === 0 ? 'active' : ''}`;
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          clearInterval(talleresAutoTimer);
          seleccionarTaller(idx, true);
        });
        dotsContainer.appendChild(dot);
      });

      seleccionarTaller(0, false);
      iniciarAutoSlideTalleres();
      renderPortadaMagazine('talleres');
    }

    async function loadTalleres() {
      if (!supabaseClient) return;
      try {
        let { data: talleres, error } = await supabaseClient.from('talleres').select('*');
        if (error) throw error;
        if (!talleres || talleres.length === 0) return;

        const cambio = guardarCacheLocal(CACHE_KEYS.talleres, talleres);
        if (cambio || !talleresPintadosEnPortada) {
          aplicarTalleresData(talleres);
        }
      } catch (err) {
        console.error('Error cargando talleres:', err.message);
      }
    }

    async function loadBooks() {
      if (!supabaseClient) return;
      try {
        let { data: libros, error } = await supabaseClient.from('libros').select('*');
        if (error) throw error;
        librosData = libros || [];
        const cambio = guardarCacheLocal(CACHE_KEYS.libros, librosData);

        if (cambio || !librosPintadosEnPortada) {
          renderPortadaMagazine('libros');
        }
        if (cambio || !salaPortadasPintadas) {
          prepararPortadasSala();
        }
        if (document.getElementById('view-obras').classList.contains('active-view') && cambio) {
          renderGridObras(librosData);
        }
        if (document.getElementById('view-sala').classList.contains('active-view')) {
          if (pendingDeepLink.seccion === 'sala' && pendingDeepLink.id) {
            inicializarSalaDeLectura(true);
          } else if (cambio || !salaLibroActual) {
            inicializarSalaDeLectura(cambio);
          }
        }
        if (document.getElementById('view-preview').classList.contains('active-view') && previewItems.length > 0 && cambio) {
          actualizarOtrosLibrosPreview();
        }
      } catch (err) {
        console.error('Error cargando libros:', err.message);
      }
    }

    async function loadAuthors() {
      if (!supabaseClient) return;
      try {
        let { data: autores, error } = await supabaseClient.from('autores').select('*');
        if (!error) {
          autoresData = autores || [];
          const cambio = guardarCacheLocal(CACHE_KEYS.autores, autoresData);
          if (cambio || !autoresPintadosEnPortada) {
            renderPortadaMagazine('autores');
          }
          if (document.getElementById('view-autores').classList.contains('active-view') && cambio) {
            renderGridAutores(autoresData);
          }
        }
      } catch (err) {
        console.error('Error cargando autores:', err.message);
      }
    }

    async function loadEdicion() {
      if (!supabaseClient) return;
      try {
        const [resProyectos, resContenido] = await Promise.all([
          supabaseClient.from('edicion').select('*'),
          supabaseClient.from('edicion_contenido').select('*').order('orden', { ascending: true })
        ]);
        const proyectos = (!resProyectos.error && resProyectos.data) ? resProyectos.data : [];
        const contenido = (!resContenido.error && resContenido.data) ? resContenido.data : [];

        edicionData = proyectos;
        const cambioProyectos = guardarCacheLocal(CACHE_KEYS.edicion, proyectos);
        const cambioContenido = guardarCacheLocal(CACHE_KEYS.edicionContenido, contenido);

        if (cambioContenido) renderStudioContenido(contenido);
        if (cambioProyectos) renderGridEdicion(edicionData);
      } catch (err) {
        console.error('Error cargando Estudio Editorial:', err.message);
        if (edicionData.length === 0) {
          renderStudioContenido([]);
          renderGridEdicion([]);
        }
      }
    }

    function registrarVisita() {
      const visitasEl = document.getElementById('visitas-counter');
      if (visitasEl && visitasEl.parentElement) {
        visitasEl.parentElement.style.display = 'none';
      }
    }

    function hidratarDesdeCacheLocal() {
      const cachedPreview = leerCacheLocal(CACHE_KEYS.preview);
      if (cachedPreview && cachedPreview.length > 0) {
        previewItems = cachedPreview;
        renderPortadaMagazine('preview');
      }

      const cachedLibros = leerCacheLocal(CACHE_KEYS.libros);
      if (cachedLibros && cachedLibros.length > 0) {
        librosData = cachedLibros;
        renderPortadaMagazine('libros');
        prepararPortadasSala();
      }

      const cachedAutores = leerCacheLocal(CACHE_KEYS.autores);
      if (cachedAutores && cachedAutores.length > 0) {
        autoresData = cachedAutores;
        renderPortadaMagazine('autores');
      }

      const cachedTalleres = leerCacheLocal(CACHE_KEYS.talleres);
      if (cachedTalleres && cachedTalleres.length > 0) {
        aplicarTalleresData(cachedTalleres);
      }

      const cachedEdicionContenido = leerCacheLocal(CACHE_KEYS.edicionContenido);
      if (cachedEdicionContenido) {
        renderStudioContenido(cachedEdicionContenido);
      }

      const cachedEdicion = leerCacheLocal(CACHE_KEYS.edicion);
      if (cachedEdicion) {
        edicionData = cachedEdicion;
        renderGridEdicion(edicionData);
      }
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') cerrarContacto();
      if (document.getElementById('view-sala').classList.contains('active-view') && document.activeElement.tagName !== 'INPUT') {
        if (e.key === 'ArrowRight') cambiarPaginaPDF(1);
        if (e.key === 'ArrowLeft') cambiarPaginaPDF(-1);
      }
      if (document.getElementById('view-preview').classList.contains('active-view') && document.activeElement.tagName !== 'INPUT') {
        if (e.key === 'ArrowRight') cambiarPaginaPreview(1);
        if (e.key === 'ArrowLeft') cambiarPaginaPreview(-1);
      }
    });

    const irASeccionOriginal = irASeccion;
    irASeccion = function(seccion) {
      irASeccionOriginal(seccion);
      if (seccion !== 'preview' && seccion !== 'sala') {
        try {
          history.pushState(null, '', `${window.location.pathname}?seccion=${encodeURIComponent(seccion)}`);
        } catch (_) {}
      }
    };

    const irAInicioOriginal = irAInicio;
    irAInicio = function() {
      irAInicioOriginal();
      if (window.location.search || window.location.hash) {
        try {
          history.pushState(null, '', window.location.pathname);
        } catch (_) {}
      }
    };

    function cargarSeccionDesdeURL() {
      const params = new URLSearchParams(window.location.search);
      const paramSeccion = params.get('seccion');
      const paramId = params.get('id');
      const hash = window.location.hash.replace('#', '');
      const seccion = paramSeccion || hash;
      const seccionesValidas = ['obras', 'sala', 'autores', 'preview', 'talleres', 'edicion'];

      if (seccionesValidas.includes(seccion)) {
        pendingDeepLink = { seccion, id: paramId };

        if (seccion === 'preview' && paramId && previewItems.length > 0) {
          const foundIdx = previewItems.findIndex(p => String(p.id) === String(paramId));
          if (foundIdx >= 0) {
            previewActiveIdx = foundIdx;
            pendingDeepLink = { seccion: null, id: null };
          }
        }

        irASeccionOriginal(seccion);
      } else {
        pendingDeepLink = { seccion: null, id: null };
        irAInicioOriginal();
      }
    }

    /* 1. Pintado instantáneo desde localStorage (cero latencia) */
    hidratarDesdeCacheLocal();
    cargarSeccionDesdeURL();
    registrarVisita();

    /* 2. Revalidación paralela inmediata contra Supabase (prioridad: Preview y Sala/Libros) */
    loadPreviewItems();
    loadBooks();
    loadAuthors();
    loadTalleres();
    loadEdicion();

    window.addEventListener('popstate', cargarSeccionDesdeURL);