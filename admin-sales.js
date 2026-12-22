import { unitPrice, wholesaleMinimum } from './pricing.js';

(() => {
  const get = id => document.getElementById(id);
  const form = get('staff-sale-form');
  const lines = get('sale-lines');
  const submit = get('sale-submit');
  const feedback = get('sale-feedback');
  const history = get('sales-history');
  const historyStatus = get('sales-history-status');
  const historyFrom = get('sales-history-from');
  const historyTo = get('sales-history-to');
  const historySeller = get('sales-history-seller');
  const historyClear = get('sales-history-clear');
  const historyFeedback = get('sales-history-feedback');
  const reportButton = get('sales-report-download');

  function historyScope() {
    const params = new URLSearchParams();
    if (historyFrom.value) params.set('desde', historyFrom.value);
    if (historyTo.value) params.set('hasta', historyTo.value);
    if (historySeller.value) params.set('asesor', historySeller.value);
    return params;
  }

  reportButton.addEventListener('click', async () => {
    const status = get('sales-report-status');
    const params = historyScope();
    const from = params.get('desde');
    const to = params.get('hasta');
    if (from && to && from > to) {
      status.textContent = 'La fecha Desde debe ser anterior o igual a Hasta.';
      return;
    }
    reportButton.disabled = true;
    status.textContent = 'Preparando Excel…';
    try {
      const response = await fetch('/api/admin/ventas.xlsx?' + params);
      if (!response.ok || !response.headers.get('Content-Type')?.includes('spreadsheetml.sheet')) {
        throw new Error(response.status === 403 ? 'Acceso exclusivo para el administrador.' : 'No se pudo descargar el reporte.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'ventas-a2m.xlsx';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      status.textContent = 'Reporte preparado.';
    } catch (error) {
      status.textContent = error.message || 'No se pudo descargar el reporte.';
    } finally {
      reportButton.disabled = false;
    }
  });
  const cancelDialog = get('sale-cancel-dialog');
  const cancelConfirm = get('sale-cancel-confirm');
  const cancelBack = get('sale-cancel-back');
  const cancelStatus = get('sale-cancel-status');
  const channels = { LIVE: 'Live', PRESENCIAL: 'Presencial', OTRO: 'Otro' };
  const categories = [
    ['all', 'Todos'], ['arabe', 'Árabes'], ['disenador', 'Diseñador'], ['nicho', 'Nicho'], ['decant', 'Decants']
  ];
  const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
  const date = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short'
  });
  let products = [];
  let page = 0;
  let pendingSale;
  let busy = false;
  let lineSequence = 0;
  let historyRequest = 0;
  let saleToCancel;

  async function request(path, options) {
    const response = await fetch('/api/admin/' + path, { cache: 'no-store', ...options });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      const error = new Error(data.error || 'No se pudo completar la operación.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function send(path, method, body) {
    return request(path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
  }

  function addLine(focus = false) {
    if (lines.children.length >= 40) return;
    const id = ++lineSequence;
    const row = document.createElement('div');
    row.className = 'staff-line';
    row.dataset.category = 'all';
    row.innerHTML = `
      <div class="field-group staff-product">
        <label for="sale-product-${id}">Perfume</label>
        <div class="staff-categories" role="group" aria-label="Categoría del perfume">
          ${categories.map(([value, label]) => `
            <button type="button" data-sale-category="${value}" aria-controls="sale-results-${id}"
              aria-pressed="${value === 'all'}">${label}</button>`).join('')}
        </div>
        <input id="sale-product-${id}" type="search" data-search class="field-input"
          placeholder="Nombre o marca" autocomplete="off" aria-controls="sale-results-${id}" />
        <input type="hidden" data-product />
        <div id="sale-results-${id}" class="staff-results" role="group" aria-label="Perfumes disponibles" hidden></div>
      </div>
      <p class="staff-availability" aria-live="polite"></p>
      <div class="field-group">
        <label for="sale-size-${id}">Presentación</label>
        <select id="sale-size-${id}" data-size class="field-input" disabled required></select>
      </div>
      <div class="field-group">
        <label for="sale-qty-${id}">Cantidad</label>
        <div class="staff-stepper">
          <button type="button" data-step="-1" aria-label="Restar una unidad">−</button>
          <input id="sale-qty-${id}" data-qty class="field-input" type="number" inputmode="numeric" min="1" max="999" value="1" required />
          <button type="button" data-step="1" aria-label="Sumar una unidad">+</button>
        </div>
      </div>
      <button type="button" data-remove class="btn-secondary" aria-label="Quitar perfume de la línea ${id}">Quitar</button>`;
    lines.append(row);
    fillSizes(row);
    updateTotal();
    if (focus) row.querySelector('[data-search]').focus();
  }

  function available(product) {
    return product && !product.agotado ? product.stock : 0;
  }

  function fold(value) {
    return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  }

  function showResults(row, query) {
    const results = row.querySelector('.staff-results');
    const terms = fold(query).trim().split(/\s+/);
    const matches = products.filter(product => {
      const name = fold(`${product.nombre} ${product.marca}`);
      return available(product) &&
        (row.dataset.category === 'all' || product.categoria === row.dataset.category) &&
        terms.every(term => name.includes(term));
    });
    results.replaceChildren();
    for (const product of matches) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.pick = product.id;
      const name = document.createElement('strong');
      name.textContent = product.categoria === 'decant' ? `${product.nombre} · ${product.tamanio_ml} ml` : product.nombre;
      const details = document.createElement('span');
      details.textContent = `${product.marca} · ${available(product)} en stock`;
      button.append(name, details);
      results.append(button);
    }
    if (!matches.length) results.textContent = 'No encontramos perfumes disponibles con esa búsqueda.';
    results.hidden = false;
  }

  function fillSizes(row) {
    const product = products.find(item => item.id === row.querySelector('[data-product]').value);
    const field = row.querySelector('[data-size]');
    const selected = field.value;
    const sizes = product?.sizes?.length ? product.sizes : product ? [{ ml: product.tamanio_ml || 100 }] : [];
    field.replaceChildren();
    field.disabled = !sizes.length;
    if (!sizes.length) field.add(new Option('Elige un perfume', ''));
    sizes.forEach((size, index) => {
      const price = index === 0 ? product.precio_soles : size.price ?? product.precio_soles;
      const option = new Option(`${size.ml} ml · ${money.format(price)}`, size.ml);
      option.dataset.price = price;
      field.add(option);
    });
    if (sizes.some(size => String(size.ml) === selected)) field.value = selected;
  }

  function updateTotal() {
    let total = 0;
    const counts = new Map();
    let valid = lines.children.length > 0;
    for (const row of lines.children) {
      const id = row.querySelector('[data-product]').value;
      const qty = row.querySelector('[data-qty]').valueAsNumber;
      if (id && Number.isInteger(qty) && qty > 0) counts.set(id, (counts.get(id) ?? 0) + qty);
    }
    const wholesale = [...counts.values()].reduce((sum, qty) => sum + qty, 0) >= wholesaleMinimum;
    for (const row of lines.children) {
      const id = row.querySelector('[data-product]').value;
      const size = row.querySelector('[data-size]').selectedOptions[0];
      const qty = row.querySelector('[data-qty]').valueAsNumber;
      const product = products.find(item => item.id === id);
      if (product) for (const option of row.querySelector('[data-size]').options) {
        option.textContent = `${option.value} ml · ${money.format(unitPrice(option.dataset.price, product.precio_soles, product.precio_mayor_soles, wholesale))}`;
      }
      const stock = available(product);
      const overStock = product && counts.get(id) > stock;
      const stockLabel = row.querySelector('.staff-availability');
      const label = product ? (overStock ? `La venta supera el stock disponible (${stock}).` : `Stock disponible: ${stock}`) : '';
      if (stockLabel.textContent !== label) stockLabel.textContent = label;
      stockLabel.classList.toggle('is-low', Boolean(overStock));
      row.querySelector('[data-step="-1"]').disabled = !product || qty <= 1;
      row.querySelector('[data-step="1"]').disabled = !product || counts.get(id) >= stock || qty >= 999;
      if (!product || !size?.value || !Number.isInteger(qty) || qty < 1 || qty > 999) {
        valid = false;
        continue;
      }
      if (overStock) valid = false;
      total += Math.round(unitPrice(size.dataset.price, product.precio_soles, product.precio_mayor_soles, wholesale) * 100) * qty;
    }
    get('sale-total').textContent = money.format(total / 100);
    get('sale-total-label').textContent = wholesale ? 'Total por mayor' : 'Total por unidad';
    submit.disabled = busy || (!pendingSale && (!valid || get('sale-items').disabled));
    submit.textContent = pendingSale ? 'Reintentar registro' : 'Registrar venta';
    for (const button of lines.querySelectorAll('[data-remove]')) {
      button.disabled = lines.children.length === 1;
    }
  }

  async function loadProducts() {
    try {
      products = (await request('ventas/productos')).productos;
      if (!lines.children.length) addLine();
      else for (const row of lines.children) {
        const selected = row.querySelector('[data-product]');
        if (selected.value && !products.some(product => product.id === selected.value)) {
          selected.value = '';
          row.querySelector('[data-search]').value = '';
        }
        fillSizes(row);
      }
      get('sale-items').disabled = busy || Boolean(pendingSale);
    } catch {
      get('sale-items').disabled = true;
      if (!pendingSale) feedback.textContent = 'No se pudo cargar el inventario. Vuelve a abrir Ventas del equipo.';
    }
    updateTotal();
  }

  function renderSale(sale) {
    const card = document.createElement('article');
    card.className = 'staff-sale';
    const heading = document.createElement('strong');
    heading.textContent = `${channels[sale.canal]} · ${money.format(sale.total_soles)}`;
    const meta = document.createElement('p');
    meta.textContent = `${date.format(new Date(sale.created_at))} · ${sale.vendedor}`;
    const list = document.createElement('ul');
    for (const item of sale.items) {
      const line = document.createElement('li');
      line.textContent = `${item.cantidad} × ${item.nombre} · ${item.ml} ml`;
      list.append(line);
    }
    card.append(heading, meta, list);
    if (sale.anulada_at) {
      const status = document.createElement('p');
      status.className = 'staff-sale-void';
      status.textContent = `Anulada · ${date.format(new Date(sale.anulada_at))}${sale.anulada_por ? ' · ' + sale.anulada_por : ''}`;
      card.append(status);
    } else {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-secondary staff-void-button';
      button.textContent = 'Anular venta';
      button.addEventListener('click', () => {
        saleToCancel = sale;
        cancelStatus.textContent = '';
        get('sale-cancel-summary').textContent = `${channels[sale.canal]} · ${money.format(sale.total_soles)} · ${sale.items.reduce((total, item) => total + item.cantidad, 0)} unidades`;
        cancelDialog.showModal();
      });
      card.append(button);
    }
    return card;
  }

  cancelBack.addEventListener('click', () => cancelDialog.close());
  cancelDialog.addEventListener('cancel', event => {
    if (cancelConfirm.disabled) event.preventDefault();
  });
  cancelConfirm.addEventListener('click', async () => {
    if (!saleToCancel || cancelConfirm.disabled) return;
    cancelConfirm.disabled = true;
    cancelBack.disabled = true;
    try {
      await send(`ventas/${encodeURIComponent(saleToCancel.id)}/anular`, 'POST', {});
      cancelStatus.textContent = 'Venta anulada. Stock devuelto al catálogo.';
      document.dispatchEvent(new Event('a2m:sale-created'));
      await Promise.all([loadHistory(), !busy && !pendingSale ? loadProducts() : undefined]);
    } catch (error) {
      cancelStatus.textContent = error.status && error.status < 500 ? error.message
        : 'No se pudo confirmar la anulación. Revisa el historial y vuelve a intentarlo si hace falta.';
      await loadHistory();
    } finally {
      saleToCancel = undefined;
      cancelConfirm.disabled = false;
      cancelBack.disabled = false;
      cancelDialog.close();
      cancelStatus.focus();
    }
  });

  async function loadHistorySellers() {
    if (get('sales-history-seller-field').hidden) return;
    try {
      const { asesores } = await request('ventas/asesores');
      const selected = historySeller.value;
      historySeller.replaceChildren(new Option('Todos', ''), ...asesores.map(seller => new Option(seller.name, seller.key)));
      if (asesores.some(seller => seller.key === selected)) historySeller.value = selected;
      historySeller.disabled = false;
      historyFeedback.textContent = '';
    } catch {
      historyFeedback.textContent = 'No se pudo cargar la lista de asesores. Vuelve a abrir Ventas del equipo.';
    }
  }

  async function loadHistory(nextPage = page) {
    const current = ++historyRequest;
    const status = historyStatus.value;
    const from = historyFrom.value;
    const to = historyTo.value;
    const seller = historySeller.value;
    const filtered = Boolean(from || to || seller || status !== 'todas');
    const prev = get('sales-prev');
    const next = get('sales-next');
    historyClear.hidden = !filtered;
    if (from && to && from > to) {
      history.textContent = 'La fecha Desde debe ser anterior o igual a Hasta.';
      prev.hidden = next.hidden = true;
      return;
    }
    const params = historyScope();
    params.set('pagina', nextPage);
    params.set('estado', status);
    prev.disabled = next.disabled = true;
    try {
      const data = await request('ventas?' + params);
      if (current !== historyRequest) return;
      if (!data.ventas.length && nextPage > 0) return loadHistory(0);
      page = nextPage;
      history.replaceChildren(...data.ventas.map(renderSale));
      if (!data.ventas.length) {
        history.textContent = filtered ? 'No hay ventas que coincidan con los filtros.' : 'Todavía no hay ventas registradas.';
      }
      prev.hidden = page === 0;
      next.hidden = !data.hayMas;
    } catch {
      if (current === historyRequest) {
        history.textContent = 'No se pudo cargar el historial.';
        prev.hidden = next.hidden = true;
      }
    } finally {
      if (current === historyRequest) prev.disabled = next.disabled = false;
    }
  }

  get('sales-history-filters').addEventListener('change', () => loadHistory(0));
  historyClear.addEventListener('click', () => {
    historyFrom.value = historyTo.value = historySeller.value = '';
    historyStatus.value = 'todas';
    loadHistory(0);
  });
  get('sales-prev').addEventListener('click', () => loadHistory(Math.max(0, page - 1)));
  get('sales-next').addEventListener('click', () => loadHistory(page + 1));
  get('sale-add-line').addEventListener('click', () => addLine(true));
  lines.addEventListener('focusin', event => {
    if (!event.target.matches('[data-search]')) return;
    const row = event.target.closest('.staff-line');
    if (row.querySelector('[data-product]').value) event.target.select();
    else showResults(row, event.target.value);
  });
  lines.addEventListener('focusout', event => {
    const row = event.target.closest('.staff-line');
    if (row && !row.querySelector('.staff-product').contains(event.relatedTarget)) {
      row.querySelector('.staff-results').hidden = true;
    }
  });
  lines.addEventListener('input', event => {
    if (event.target.matches('[data-search]')) {
      const row = event.target.closest('.staff-line');
      row.querySelector('[data-product]').value = '';
      fillSizes(row);
      showResults(row, event.target.value);
    }
    updateTotal();
  });
  lines.addEventListener('keydown', event => {
    if (!event.target.matches('[data-search]')) return;
    const results = event.target.closest('.staff-product').querySelector('.staff-results');
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!results.hidden) results.querySelector('[data-pick]')?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      results.hidden = true;
    }
  });
  lines.addEventListener('click', event => {
    const row = event.target.closest('.staff-line');
    if (!row) return;
    const category = event.target.closest('[data-sale-category]');
    if (category) {
      row.dataset.category = category.dataset.saleCategory;
      for (const button of row.querySelectorAll('[data-sale-category]')) {
        button.setAttribute('aria-pressed', String(button === category));
      }
      if (!row.querySelector('[data-product]').value) row.querySelector('[data-search]').value = '';
      showResults(row, '');
      return;
    }
    const pick = event.target.closest('[data-pick]');
    if (pick) {
      const product = products.find(item => item.id === pick.dataset.pick);
      if (!available(product)) return;
      row.querySelector('[data-product]').value = product.id;
      row.querySelector('[data-search]').value = product.nombre;
      row.querySelector('[data-qty]').value = '1';
      fillSizes(row);
      row.querySelector('.staff-results').hidden = true;
      if (document.activeElement === pick) row.querySelector('[data-size]').focus();
      else if (document.activeElement === row.querySelector('[data-search]')) document.activeElement.blur();
      updateTotal();
      return;
    }
    const step = event.target.closest('[data-step]');
    if (step) {
      const quantity = row.querySelector('[data-qty]');
      quantity.value = Math.max(1, (quantity.valueAsNumber || 1) + Number(step.dataset.step));
      updateTotal();
      return;
    }
    if (event.target.closest('[data-remove]') && lines.children.length > 1) {
      row.remove();
      updateTotal();
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || submit.disabled) return;
    if (!pendingSale) {
      pendingSale = {
        id: crypto.randomUUID(),
        canal: get('sale-channel').value,
        items: [...lines.children].map(row => ({
          producto: row.querySelector('[data-product]').value,
          ml: Number(row.querySelector('[data-size]').value),
          cantidad: row.querySelector('[data-qty]').valueAsNumber
        }))
      };
    }
    busy = true;
    get('sale-items').disabled = true;
    get('sale-channel').disabled = true;
    feedback.textContent = 'Guardando venta…';
    updateTotal();
    try {
      const { venta } = await send('ventas', 'POST', pendingSale);
      pendingSale = undefined;
      lines.replaceChildren();
      feedback.textContent = `Venta registrada por ${money.format(venta.total_soles)}. Stock actualizado.`;
      document.dispatchEvent(new Event('a2m:sale-created'));
      await loadHistory(0);
      loadHistorySellers();
    } catch (error) {
      if (error.status >= 400 && error.status < 500) {
        pendingSale = undefined;
        feedback.textContent = error.message;
      } else {
        feedback.textContent = 'No se pudo confirmar la venta. Usa Reintentar registro para comprobarla sin duplicarla.';
      }
    } finally {
      busy = false;
      get('sale-channel').disabled = Boolean(pendingSale);
      if (!pendingSale) await loadProducts();
      updateTotal();
    }
  });

  const advisorForm = get('advisor-form');
  const advisorList = get('advisor-list');
  const advisorFeedback = get('advisor-feedback');
  async function loadAdvisors() {
    try {
      const { asesores } = await request('asesores');
      advisorList.replaceChildren();
      if (!asesores.length) advisorList.textContent = 'Todavía no hay asesores habilitados.';
      for (const advisor of asesores) {
        const row = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = advisor.nombres ? `${advisor.nombres} · DNI ${advisor.dni}` : `DNI ${advisor.dni}`;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-secondary';
        button.textContent = 'Quitar acceso';
        button.addEventListener('click', () => changeAccess(advisor.dni, false, button));
        row.append(label, button);
        advisorList.append(row);
      }
    } catch (error) {
      advisorFeedback.textContent = error.message;
    }
  }
  async function changeAccess(dni, habilitado, button) {
    button.disabled = true;
    try {
      await send('asesores', 'PATCH', { dni, habilitado });
      advisorFeedback.textContent = habilitado ? 'Acceso habilitado.' : 'Acceso retirado.';
      if (habilitado) advisorForm.reset();
      await loadAdvisors();
    } catch (error) {
      advisorFeedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }
  advisorForm.addEventListener('submit', event => {
    event.preventDefault();
    changeAccess(get('advisor-dni').value.trim(), true, advisorForm.querySelector('button'));
  });

  document.addEventListener('a2m:staff-view', event => {
    if (event.detail === 'sales') {
      if (!busy && !pendingSale) loadProducts();
      loadHistorySellers();
      loadHistory();
    } else {
      loadAdvisors();
    }
  });
})();
