import express from 'express';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

// Carrega as variáveis do arquivo .env
dotenv.config();

const app = express();
app.use(express.json());

// Conexão com o Supabase
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

// Rota principal de teste
app.get('/', (req, res) => {
  res.send('API de Finanças Rodando! 🚀');
});

// Rota do Webhook do Pix (Recebe e diferencia ENTRADA e SAIDA)
app.post('/webhook/pix', async (req, res) => {
  try {
    const { nome, valor, tipo } = req.body;

    if (!nome || !valor) {
      return res.status(400).json({ error: 'Campos "nome" e "valor" são obrigatórios.' });
    }

    // Normaliza o tipo para caixa alta e valida se é 'ENTRADA' ou 'SAIDA' (padrão: SAIDA)
    const tipoTransacao = tipo ? tipo.toUpperCase() : 'SAIDA';
    
    if (!['ENTRADA', 'SAIDA'].includes(tipoTransacao)) {
      return res.status(400).json({ error: 'O tipo deve ser "ENTRADA" ou "SAIDA".' });
    }

    console.log(`\n📥 Novo Pix [${tipoTransacao}]: R$ ${valor} | Contato: "${nome}"`);

    // 1. Buscar ou criar o contato
    let { data: contato } = await supabase
      .from('contatos')
      .select('id')
      .ilike('nome', nome)
      .maybeSingle();

    if (!contato) {
      console.log(`👤 Criando novo contato: "${nome}"`);
      const { data: novoContato, error: errCriar } = await supabase
        .from('contatos')
        .insert([{ nome }])
        .select('id')
        .single();

      if (errCriar) throw errCriar;
      contato = novoContato;
    }

    // 2. Registrar a transação com o tipo explícito
    const { data: transacao, error: errTransacao } = await supabase
      .from('transacoes')
      .insert([{
        contato_id: contato.id,
        valor: parseFloat(valor),
        tipo: tipoTransacao
      }])
      .select('*')
      .single();

    if (errTransacao) throw errTransacao;

    // 3. Buscar todo o histórico com esse contato para somar separado
    const { data: historico, error: errHistorico } = await supabase
      .from('transacoes')
      .select('valor, tipo')
      .eq('contato_id', contato.id);

    if (errHistorico) throw errHistorico;

    // Calcula total enviado (SAIDA) e total recebido (ENTRADA) separadamente
    const totalEnviado = historico
      .filter(t => t.tipo === 'SAIDA')
      .reduce((acc, t) => acc + Number(t.valor), 0);

    const totalRecebido = historico
      .filter(t => t.tipo === 'ENTRADA')
      .reduce((acc, t) => acc + Number(t.valor), 0);

    console.log(`✅ Pix [${tipoTransacao}] registrado com sucesso!`);
    console.log(`📊 Totais com ${nome} -> Enviado: R$ ${totalEnviado.toFixed(2)} | Recebido: R$ ${totalRecebido.toFixed(2)}`);

    return res.status(200).json({
      success: true,
      message: 'Pix registrado com sucesso!',
      transacao_registrada: transacao,
      resumo_contato: {
        nome,
        total_enviado: totalEnviado,
        total_recebido: totalRecebido,
        saldo_com_contato: totalRecebido - totalEnviado
      }
    });

  } catch (error) {
    console.error('❌ Erro ao processar Pix:', error.message);
    return res.status(500).json({ error: error.message });
  }
});

// Rota de consulta do mês com totais separados (Entradas x Saídas)
app.get('/gastos/mes', async (req, res) => {
  try {
    const dataAtual = new Date();
    const mes = parseInt(req.query.mes) || (dataAtual.getMonth() + 1);
    const ano = parseInt(req.query.ano) || dataAtual.getFullYear();

    const inicioMes = new Date(ano, mes - 1, 1).toISOString();
    const fimMes = new Date(ano, mes, 0, 23, 59, 59, 999).toISOString();

    const { data: transacoes, error } = await supabase
      .from('transacoes')
      .select(`
        valor,
        tipo,
        data_transacao,
        contatos ( id, nome )
      `)
      .gte('data_transacao', inicioMes)
      .lte('data_transacao', fimMes);

    if (error) throw error;

    let totalGeralEnviado = 0;
    let totalGeralRecebido = 0;
    const resumoPorContato = {};

    transacoes.forEach((t) => {
      const nome = t.contatos ? t.contatos.nome : 'Desconhecido';
      const valor = parseFloat(t.valor);
      const tipo = t.tipo;

      if (!resumoPorContato[nome]) {
        resumoPorContato[nome] = {
          nome,
          total_enviado: 0,
          total_recebido: 0,
          qtd_pix_enviados: 0,
          qtd_pix_recebidos: 0
        };
      }

      if (tipo === 'SAIDA') {
        resumoPorContato[nome].total_enviado += valor;
        resumoPorContato[nome].qtd_pix_enviados += 1;
        totalGeralEnviado += valor;
      } else if (tipo === 'ENTRADA') {
        resumoPorContato[nome].total_recebido += valor;
        resumoPorContato[nome].qtd_pix_recebidos += 1;
        totalGeralRecebido += valor;
      }
    });

    return res.status(200).json({
      periodo: `${mes.toString().padStart(2, '0')}/${ano}`,
      balanco_geral: {
        total_enviado: totalGeralEnviado,
        total_recebido: totalGeralRecebido,
        saldo_liquido: totalGeralRecebido - totalGeralEnviado
      },
      detalhamento_por_contato: Object.values(resumoPorContato)
    });

  } catch (error) {
    console.error('❌ Erro ao buscar balanço do mês:', error.message);
    return res.status(500).json({ error: error.message });
  }
});

// Inicialização do servidor
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Servidor rodando em: http://localhost:${PORT}`);
});