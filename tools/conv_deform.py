# python -I conv_deform.py <in.onnx> <out.onnx>
# BiRefNet-lite 的可變形卷積（deform_conv2d_onnx_exporter 拆成 GatherND 的版本）一次把 K×K 個取樣點全部展開
# （[1,1,C,K²,H,W]，第一個解碼區塊 7×7 一個張量就 306MB、同時活著十幾個 → wasm 記憶體 3GB）
# → 改成「一次一列（K 個取樣點）」：GridSample 雙線性取樣 → 乘調變遮罩 → 1×1 卷積（權重＝原本 7×7 權重的那一列）→ 累加
# 數學上一樣（取樣、遮罩、權重都照原本的），只是不再一次全部展開。權重從 int8 還原成 float（原本的動態量化拿掉，誤差反而小）
import sys, re, collections, numpy as np, onnx
from onnx import helper, numpy_helper, TensorProto

src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src)
g = m.graph
init = {t.name: t for t in g.initializer}
nodes = list(g.node)
byname = {n.name: n for n in nodes}
const = {n.output[0]: numpy_helper.to_array(n.attribute[0].t) for n in nodes if n.op_type == 'Constant'}
def val(name):
    if name in init: return numpy_helper.to_array(init[name])
    return const[name]

prefixes = []
for n in nodes:
    if n.op_type == 'ConvInteger' and n.input[0].endswith('atrous_conv/Reshape_20_output_0_quantized'):
        k = [a.ints for a in n.attribute if a.name == 'kernel_shape'][0][0]
        if k >= 3: prefixes.append((n.input[0][:-len('Reshape_20_output_0_quantized')], n))

new_init = []
insert_before = {}   # BN 節點名 → 新節點
done = []
for P, cint in prefixes:
    K = [a.ints for a in cint.attribute if a.name == 'kernel_shape'][0][0]
    pad_node = byname[P + 'Pad']
    X = pad_node.input[0]
    pads = val(pad_node.input[1]).tolist()          # [0,0,p,p,0,0,p,p]
    pad = int(pads[2]); assert pads[2] == pads[3] == pads[6] == pads[7], pads
    shp6 = val(byname[P + 'Reshape'].input[1]).tolist()   # [1,1,K²,2,H,W]
    KK, H, W = shp6[2], shp6[4], shp6[5]; assert KK == K * K
    O = byname[P + 'Reshape'].input[0]               # [1,2K²,H,W]（dy,dx 交錯）
    MASK = P + 'Mul_output_0'                         # 2·sigmoid，[1,K²,H,W]
    assert byname[P + 'Mul'].input[0] == P + 'Sigmoid_output_0'
    # 權重：ConvInteger(x_q, w_q, x_zp, w_zp) × (x_scale·w_scale)
    wq, wzp = val(cint.input[1]).astype(np.float32), val(cint.input[3]).astype(np.float32)
    smul = [n for n in nodes if n.op_type == 'Mul' and P + 'Reshape_20_output_0_scale' in n.input][0]
    wsc = val([i for i in smul.input if i != P + 'Reshape_20_output_0_scale'][0]).astype(np.float32)
    Cout, C = wq.shape[0], wq.shape[1]
    def bc(a): return a.reshape(-1, 1, 1, 1) if a.size == Cout else a
    Wf = (wq - bc(wzp)) * bc(wsc)                     # [Cout,C,K,K]
    bias = P + 'Unsqueeze_output_0'
    OUT = P + 'Add_3_output_0'
    bn = [n for n in nodes if OUT in n.input]; assert len(bn) == 1 and bn[0].op_type == 'BatchNormalization'
    q = P + 'lowmem/'
    def I(name, arr):
        t = numpy_helper.from_array(np.ascontiguousarray(arr), q + name); new_init.append(t); return q + name
    nn = []
    def N(op, ins, outs, **kw):
        nn.append(helper.make_node(op, ins, [q + o for o in outs], name=q + outs[0], **kw)); return q + outs[0]
    # 取樣位置（原圖座標，GridSample 要 x,y 順序、正規化到 −1～1、align_corners=1）
    o5 = N('Reshape', [O, I('shp_o5', np.array([1, KK, 2, H, W], np.int64))], ['o5'])
    oxy = N('Gather', [o5, I('swap', np.array([1, 0], np.int64))], ['oxy'], axis=2)
    ki, kj = np.divmod(np.arange(KK), K)
    bx = np.zeros((1, KK, 2, 1, W), np.float32); bx[0, :, 0, 0, :] = np.arange(W)[None, :] + kj[:, None] - pad
    by = np.zeros((1, KK, 2, H, 1), np.float32); by[0, :, 1, :, 0] = np.arange(H)[None, :] + ki[:, None] - pad
    p1 = N('Add', [oxy, I('bx', bx)], ['p1'])
    p2 = N('Add', [p1, I('by', by)], ['p2'])
    sc = np.array([2.0 / (W - 1), 2.0 / (H - 1)], np.float32).reshape(1, 1, 2, 1, 1)
    p3 = N('Mul', [p2, I('sc', sc)], ['p3'])
    G = N('Sub', [p3, I('one', np.array(1.0, np.float32))], ['grid'])          # [1,K²,2,H,W]
    wq_raw, zp_raw = val(cint.input[1]), val(cint.input[3])
    if wsc.size == Cout:
        dq_s = I('dq_s', wsc.reshape(Cout).astype(np.float32))
        dq_z = I('dq_z', np.broadcast_to(zp_raw.reshape(-1), (Cout,)).astype(wq_raw.dtype).copy()); dq_kw = {'axis': 0}
    else:
        assert wsc.size == 1 and zp_raw.size == 1
        dq_s = I('dq_s', np.array(wsc.reshape(()), np.float32)); dq_z = I('dq_z', np.array(zp_raw.reshape(()), wq_raw.dtype)); dq_kw = {}
    acc = None
    for r in range(K):
        st, en = I('st%d' % r, np.array([r * K], np.int64)), I('en%d' % r, np.array([(r + 1) * K], np.int64))
        ax1 = I('ax1_%d' % r, np.array([1], np.int64))
        gr = N('Slice', [G, st, en, ax1], ['g%d' % r])                            # [1,K,2,H,W]
        gt = N('Transpose', [gr], ['gt%d' % r], perm=[0, 1, 3, 4, 2])              # [1,K,H,W,2]
        g4 = N('Reshape', [gt, I('gs%d' % r, np.array([1, K * H, W, 2], np.int64))], ['g4_%d' % r])
        sr = N('GridSample', [X, g4], ['samp%d' % r], align_corners=1, mode='bilinear', padding_mode='zeros')   # [1,C,K·H,W]
        s5 = N('Reshape', [sr, I('ss%d' % r, np.array([1, C, K, H, W], np.int64))], ['s5_%d' % r])
        mr = N('Slice', [MASK, st, en, ax1], ['m%d' % r])                         # [1,K,H,W]
        m5 = N('Reshape', [mr, I('ms%d' % r, np.array([1, 1, K, H, W], np.int64))], ['m5_%d' % r])
        sm = N('Mul', [s5, m5], ['sm%d' % r])
        s4 = N('Reshape', [sm, I('cs%d' % r, np.array([1, C * K, H, W], np.int64))], ['s4_%d' % r])
        # 權重照舊存 int8（檔案小），DequantizeLinear 在載入時就被 ORT 先算成 float；通道＝c·K＋kj
        wqr = I('wq%d' % r, wq_raw[:, :, r, :].reshape(Cout, C * K, 1, 1))
        wr = N('DequantizeLinear', [wqr, dq_s, dq_z], ['w%d' % r], **dq_kw)
        y = N('Conv', [s4, wr], ['y%d' % r], kernel_shape=[1, 1])
        acc = y if acc is None else N('Add', [acc, y], ['acc%d' % r])
    nn.append(helper.make_node('Add', [acc, bias], [OUT], name=q + 'out'))
    insert_before[bn[0].name] = nn
    done.append((P, K, H, W, C, Cout))

# 原本產生 OUT 的節點拿掉，再把沒人用的節點一路清掉
outs_new = {n.output[0] for v in insert_before.values() for n in v}
rebuilt = []
for n in nodes:
    if n.name in insert_before: rebuilt.extend(insert_before[n.name])
    if n.op_type == 'Add' and n.output[0] in {d[0] + 'Add_3_output_0' for d in done} and not n.name.endswith('lowmem/out'): continue
    rebuilt.append(n)
graph_out = {o.name for o in g.output}
while True:
    used = collections.Counter(i for n in rebuilt for i in n.input)
    keep = [n for n in rebuilt if any(o in graph_out or used[o] for o in n.output)]
    if len(keep) == len(rebuilt): break
    rebuilt = keep
del g.node[:]; g.node.extend(rebuilt)
used = {i for n in rebuilt for i in n.input}
inits = [t for t in g.initializer if t.name in used] + [t for t in new_init if t.name in used]
del g.initializer[:]; g.initializer.extend(inits)
del g.value_info[:]
onnx.checker.check_model(m)
onnx.save(m, dst)
for d in done: print('換掉', d[0], 'K=%d H=%d W=%d C=%d Cout=%d' % d[1:])
print('節點', len(nodes), '→', len(rebuilt))
